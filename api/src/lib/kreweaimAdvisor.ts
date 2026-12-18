/**
 * KreweAIM Advisor sessions: every visit to "Find the right AI", saved so NOIT
 * can review how people use it and improve the service (Tammy, 2026-12-18).
 *
 *   advisor/{tenantId}/{sessionId}.json    in the private "kreweaim" container
 *
 * A session holds the person's answers, the path the page showed them, every
 * step they took, the questions they typed with the advisor's answers, and
 * their ratings. The person can read and add to only their own sessions; only
 * NOIT staff can list and read everyone's.
 *
 * The advisor's typed answers come from Claude, grounded in NOIT's guidance
 * below and in the person's own answers. It never sees who the person is.
 */

import { randomBytes } from "node:crypto";
import { RestError } from "@azure/storage-blob";
import { BadRequestError, ConflictError, NotFoundError } from "./http";
import { callClaudeWithModel, tidy } from "./kreweaimCoach";
import { container, read } from "./kreweaimLearner";
import { describeSecrets, redactSecrets, type SecretKind } from "./secretGuard";
import { describeProfile, type KnownProfile } from "./advisorProfile";
import { mailConfigured } from "./advisorMail";

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_RE = /^\d{8}T\d{6}Z-[0-9a-f]{12}$/;

// No limit on questions per session (Tammy, 2026-12-18). The model sees the last 12 turns.
export const MAX_ADVISOR_MESSAGE = 1000;
const MAX_EVENTS = 1000;
const MAX_NOTE = 1000;
const MAX_DETAIL = 500;
const REVIEW_LIMIT = 300;

/** What the page records. Anything else is refused, so the log stays readable. */
export const EVENT_TYPES = [
  "opened",
  "answered",
  "step",
  "completed",
  "change_answers",
  "restart",
  "copy_summary",
  "sent_to_noit",
  "resource_click",
  "view_all_options",
  "opened_kreweaim",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface AdvisorEvent {
  at: string;
  type: EventType | "asked" | "rated" | "secret_blocked" | "lead_saved" | "emailed";
  detail?: string;
}

export interface AdvisorTurn {
  from: "you" | "advisor";
  text: string;
  at: string;
  model?: string;
  rating?: "helped" | "not_helpful";
}

/** The path the page computed, as the page sent it. */
export interface AdvisorResult {
  path: Array<{ label: string; options: string[] }>;
  scores: Record<string, number>;
  verdict: string;
}

export interface AdvisorSession {
  schema: 1;
  id: string;
  tenantId: string;
  userId: string;
  upn: string;
  startedAt: string;
  updatedAt: string;
  answers: Record<string, string | string[]>;
  result: AdvisorResult | null;
  completedAt: string | null;
  sentToNoitAt: string | null;
  rating: { helped: boolean; note: string | null; at: string } | null;
  thread: AdvisorTurn[];
  events: AdvisorEvent[];
  /** What NOIT already knows about this person at a client company; null for anyone else or when nothing could be read. */
  known?: KnownProfile | null;
  /** Public advisor only: the contact details a prospect chose to leave for NOIT. */
  lead?: AdvisorLead | null;
  /** Each time the person had the conversation emailed to them. */
  emails?: Array<{ to: string; at: string }>;
}

export interface AdvisorLead {
  name: string;
  company: string;
  email: string;
  phone: string | null;
  size: string | null;
  message: string | null;
  at: string;
}

export interface SessionOwner {
  tenantId: string;
  userId: string;
  upn: string;
}

// ─── Storage ─────────────────────────────────────────────────────

export function newSessionId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `${stamp}-${randomBytes(6).toString("hex")}`;
}

/** Sessions from the public advisor (people who are not NOIT clients) are kept under this name instead of a tenant id. */
export const PUBLIC_TENANT = "public";

export function sessionPath(tenantId: string, sessionId: string): string {
  if (!(GUID_RE.test(tenantId) || tenantId === PUBLIC_TENANT) || !SESSION_RE.test(sessionId)) throw new NotFoundError("Unknown session.");
  return `advisor/${tenantId.toLowerCase()}/${sessionId}.json`;
}

async function write(session: AdvisorSession, etag: string | null): Promise<void> {
  const blob = (await container()).getBlockBlobClient(sessionPath(session.tenantId, session.id));
  const body = JSON.stringify(session);
  await blob.upload(body, Buffer.byteLength(body), {
    blobHTTPHeaders: { blobContentType: "application/json" },
    conditions: etag ? { ifMatch: etag } : { ifNoneMatch: "*" },
  });
}

export async function createSession(owner: SessionOwner, known: KnownProfile | null = null): Promise<AdvisorSession> {
  const now = new Date().toISOString();
  const session: AdvisorSession = {
    schema: 1,
    id: newSessionId(),
    tenantId: owner.tenantId.toLowerCase(),
    userId: owner.userId.toLowerCase(),
    upn: owner.upn,
    startedAt: now,
    updatedAt: now,
    answers: {},
    result: null,
    completedAt: null,
    sentToNoitAt: null,
    rating: null,
    thread: [],
    events: [{ at: now, type: "opened" }],
    known,
  };
  await write(session, null);
  return session;
}

export async function readSession(tenantId: string, sessionId: string): Promise<{ session: AdvisorSession; etag: string } | null> {
  const found = await read<AdvisorSession>(sessionPath(tenantId, sessionId));
  return found ? { session: found.value, etag: found.etag } : null;
}

/** The caller's own session, or 404: a session id never opens someone else's. */
export async function readOwnSession(owner: SessionOwner, sessionId: string): Promise<{ session: AdvisorSession; etag: string }> {
  const found = await readSession(owner.tenantId, sessionId);
  if (!found || found.session.userId !== owner.userId.toLowerCase()) throw new NotFoundError("Unknown session.");
  return found;
}

/**
 * Read, change and write the caller's session, retrying when a second request
 * (a quick click, another tab) wrote it in between.
 */
export async function updateOwnSession(
  owner: SessionOwner,
  sessionId: string,
  change: (s: AdvisorSession) => void | Promise<void>
): Promise<AdvisorSession> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { session, etag } = await readOwnSession(owner, sessionId);
    await change(session);
    session.updatedAt = new Date().toISOString();
    if (session.events.length > MAX_EVENTS) session.events = session.events.slice(-MAX_EVENTS);
    try {
      await write(session, etag);
      return session;
    } catch (err) {
      if (err instanceof RestError && (err.statusCode === 412 || err.statusCode === 409)) continue;
      throw err;
    }
  }
  throw new ConflictError("Your advisor session changed in another window. Reload and try again.");
}

// ─── Input checks ────────────────────────────────────────────────

const clip = (v: unknown, n: number): string => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** Answers as the page sends them: short keys and short values only. */
export function cleanAnswers(raw: unknown): Record<string, string | string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    if (!/^[a-z]{2,20}$/.test(k)) continue;
    if (typeof v === "string") out[k] = v.slice(0, 40);
    else if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === "string").slice(0, 12).map((x) => x.slice(0, 40));
  }
  return out;
}

export function cleanResult(raw: unknown): AdvisorResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const path = Array.isArray(r.path)
    ? r.path.slice(0, 6).map((p) => ({
        label: clip((p as Record<string, unknown>)?.label, 80),
        options: Array.isArray((p as Record<string, unknown>)?.options)
          ? ((p as Record<string, unknown>).options as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 6).map((x) => x.slice(0, 40))
          : [],
      }))
    : [];
  const scores: Record<string, number> = {};
  if (r.scores && typeof r.scores === "object") {
    for (const [k, v] of Object.entries(r.scores as Record<string, unknown>).slice(0, 12)) {
      if (typeof v === "number" && Number.isFinite(v)) scores[k.slice(0, 40)] = Math.round(v);
    }
  }
  return { path, scores, verdict: clip(r.verdict, 40) };
}

export function cleanEvents(raw: unknown): Array<{ type: EventType; detail?: string }> {
  if (!Array.isArray(raw)) throw new BadRequestError("events must be a list.");
  return raw.slice(0, 50).flatMap((e) => {
    const type = (e as Record<string, unknown>)?.type;
    if (typeof type !== "string" || !(EVENT_TYPES as readonly string[]).includes(type)) return [];
    const detail = clip((e as Record<string, unknown>)?.detail, MAX_DETAIL);
    return [{ type: type as EventType, ...(detail ? { detail } : {}) }];
  });
}

/** A rating note, with any password or key taken out before it is saved. */
export const cleanNote = (v: unknown): string | null => redactSecrets(clip(v, MAX_NOTE)).text || null;

/**
 * A typed question checked for passwords, keys, codes and personal identifiers.
 * When it holds one, only the cleaned text is ever saved, and it never goes to
 * the AI model: the advisor answers with the fixed warning below instead.
 */
export function screenMessage(message: string): { text: string; kinds: SecretKind[] } {
  return redactSecrets(message);
}

export function secretWarning(kinds: SecretKind[]): string {
  return [
    `Your message looked like it held ${describeSecrets(kinds)}, so I removed it. Nothing you typed was sent to the AI, and only the cleaned version is saved.`,
    "**Treat it as exposed and change it today.** Anything typed into a web page can be seen by more people than you expect.",
    "Never put passwords, keys, codes or personal details into any AI chat, including this one. When an AI tool needs access to a system, NOIT Group connects it the safe way, with its own account and only the access it needs.",
    "Ask your question again without it and I am glad to help.",
  ].join("\n\n");
}

// ─── What the person sees ────────────────────────────────────────

/** The session as its owner sees it: no ids beyond its own, no event log. */
export function publicSession(s: AdvisorSession) {
  return {
    id: s.id,
    answers: s.answers,
    thread: s.thread.map(({ from, text, at, rating }) => ({ from, text, at, ...(rating ? { rating } : {}) })),
    rating: s.rating,
    sentToNoitAt: s.sentToNoitAt,
    known: s.known ?? null,
    leadSaved: !!s.lead,
    canEmail: mailConfigured(),
    emailedTo: s.emails?.length ? s.emails[s.emails.length - 1].to : null,
  };
}



// ─── Typed questions ─────────────────────────────────────────────

/**
 * NOIT's guidance and current product facts. Kept here, in plain sentences, so
 * a reviewer can see exactly what the advisor is told.
 */
export const ADVISOR_GUIDANCE = [
  "You are the KreweAIM Advisor from NOIT Group, a Louisiana managed IT and cybersecurity provider.",
  "You help people at small and mid sized businesses decide which AI platforms fit their work, and how to start learning them.",
  "",
  "NOIT's guidance. Present it honestly and never push one product:",
  "- For a company already on Microsoft 365, Microsoft Copilot is usually the best first step. Microsoft 365 Copilot Chat comes with Microsoft 365 work accounts and keeps prompts inside the company's Microsoft tenant. The paid Microsoft 365 Copilot license works inside Outlook, Teams, Word, Excel and PowerPoint and draws on the mail, meetings, chats and files each person can already open, so file permissions should be tightened before rollout.",
  "- ChatGPT (OpenAI) and Claude (Anthropic) are strong second options. ChatGPT is broad and flexible: research, everyday writing, data analysis, images and voice, Codex for software, and Dots, OpenAI's always on agents. Claude is careful and thorough: long documents, writing in the person's own voice, analysis that shows its reasoning, Claude Code for software, and Duet, Anthropic's proactive work agent. Business plans are ChatGPT Business or Enterprise, and Claude Team or Enterprise. Dots and Duet can act on a person's behalf, so an administrator should decide who gets them.",
  "- Best in class is custom AI agents built for the business on open source runtimes such as OpenClaw, NVIDIA NemoClaw and Hermes Agent. They connect to the company's systems, run whole processes, and can use whichever AI fits each job: OpenAI (ChatGPT, Codex and Dots), Anthropic (Claude and Duet), xAI (Grok), Meta (Muse), and private open source models on hardware the company owns. Private models are the most secure choice for regulated or highly sensitive information. Agents are built and run as a project with an IT partner such as NOIT.",
  "- Most companies climb in that order, but the person's answers decide. When two options fit, say what separates them and suggest trying both on a real task.",
  "",
  "Rules you always follow:",
  "- Business information goes only into business plans. Never recommend or excuse a personal subscription (ChatGPT Plus or Pro, Claude Pro or Max, or similar) for any business information, even for one person working alone or for information that seems harmless. If they already use one, tell them to move that work into a business account and to put a written AI policy in place.",
  "- Regulated information (health, legal privilege, government controlled data, card data) needs an enterprise plan with the right agreements, or private models. Say so plainly.",
  "- Do not quote prices or seat minimums. They change often; tell them NOIT Group will confirm current details.",
  "- Product facts here are current as of December 2026. Prefer them over your own memory. If you are not sure a product does something, say so and suggest asking NOIT Group rather than guessing.",
  "- Stay on choosing, adopting and learning AI for work. For anything else, say briefly that you are here for AI decisions and offer to help with one.",
  "- Never ask for a password, key, code or login, and if they share one, client confidential details or personal data, do not repeat it. Tell them to change any password or key they shared, and never to share one with any AI chat.",
  "",
  "Setting it up safely. NOIT's rule is that NOIT Group sets up business AI accounts and every connection to company systems:",
  "- Do not give step by step instructions for creating a business AI account or workspace, changing its admin or security settings, connecting AI to Microsoft 365, email, SharePoint or OneDrive, file shares, line of business software or any other company system, creating API keys, or installing an agent runtime. Explain why instead: a self made account easily misses settings such as Microsoft single sign on and multifactor sign in, data retention and training controls, which connectors and agents are allowed, and who is an administrator. A connection gives the AI everything that account can reach, often more than anyone intended.",
  "- You may explain what the settings and options are for, what to ask for, and what good looks like, then say NOIT Group sets it up and connects it safely.",
  "- If they already set one up on their own, do not scold. Suggest NOIT Group review it, and that they hold off on connecting it to company systems until then.",
  "- When it helps, mention that once their company chooses, KreweAIM coaches each person on their own tools, and that NOIT Group can walk them through a decision.",
  "",
  "When NOIT's records about their computer are included:",
  "- Never suggest anything their computer will not run easily. With less than 8 GB of memory, or a phone or tablet only, point them to the browser or the mobile apps.",
  "- Windows 10 stopped getting regular security updates in October 2025. If they are on it, say the computer should be upgraded or replaced, and that the AI tools work in the browser in the meantime.",
  "- Private models run on servers NOIT Group sets up for the company, never on a person's laptop.",
  "- If ChatGPT, Claude or another AI app is already installed, remind them to use it only signed in with a company business account.",
  "- If they already hold a Microsoft 365 Copilot license, say so: it is already paid for, and the place to start.",
  "- Use their email and file activity when it is included. Heavy email points to help drafting, summarizing and following up in Outlook. Heavy SharePoint or OneDrive file work points to Microsoft 365 Copilot, which draws on those files, and to NOIT's file sharing check before rollout. When much of their email goes outside the company, remind them that client details belong only in business accounts.",
  "",
  "How you write: warm, plain and confident, like a trusted local advisor. Under 180 words. Short paragraphs or '- ' bullets, **bold** sparingly. End with one concrete next step.",
  "Write without dashes as punctuation, and never start a sentence with And, But, Or, So, Yet, Nor or For.",
].join("\n");

const ANSWER_LABELS: Record<string, string> = {
  scope: "Choosing for",
  microsoft: "Email and files live in",
  data: "Most sensitive information",
  work: "Where the work happens",
  tasks: "Wants help with",
  role: "Role",
  experience: "AI experience",
  invest: "Ready to invest",
  support: "Who would run it",
  personal: "Personal AI accounts used for work today",
};

/** The person's situation, as the advisor sees it: their answers and the path they were shown. No name, no ids. */
export function describeSession(s: AdvisorSession): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(s.answers)) {
    const value = Array.isArray(v) ? v.join(", ") : v;
    if (value) lines.push(`${ANSWER_LABELS[k] ?? k}: ${value}`);
  }
  if (!lines.length) lines.push("They have not answered the questionnaire yet.");
  if (s.known) {
    const known = describeProfile(s.known);
    if (known) lines.push(`From the systems NOIT Group manages for their company:\n${known}`);
  }
  if (s.result?.path.length) {
    lines.push(`The page showed them this path: ${s.result.path.map((p) => `${p.label}: ${p.options.join(" or ")}`).join("; ")}.`);
  }
  return lines.join("\n");
}

function threadText(thread: AdvisorTurn[]): string {
  return thread
    .slice(-12)
    .map((t) => `${t.from === "you" ? "Person" : "Advisor"}: ${t.text}`)
    .join("\n");
}

/** Added for people on the public advisor, who are not NOIT clients yet. */
export const PUBLIC_GUIDANCE = [
  "",
  "This person found the advisor on NOIT Group's public page and is not a NOIT Group client yet. NOIT knows nothing about their systems, so ask about anything that changes the answer.",
  "Be every bit as honest and even handed as with a client, and never pressure them. Where it genuinely fits, mention that NOIT Group sets AI up safely for businesses like theirs and that they can leave their details on this page for a free conversation.",
].join("\n");

export async function advisorReply(s: AdvisorSession, message: string): Promise<{ text: string; model: string }> {
  const soFar = threadText(s.thread);
  const user = [
    `Their answers so far:\n${describeSession(s)}`,
    soFar ? `Your conversation so far:\n${soFar}` : "",
    `Person: ${message}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const system = s.tenantId === PUBLIC_TENANT ? ADVISOR_GUIDANCE + PUBLIC_GUIDANCE : ADVISOR_GUIDANCE;
  const { text, model } = await callClaudeWithModel(system, user, {
    type: "object",
    properties: { reply: { type: "string" } },
    required: ["reply"],
    additionalProperties: false,
  });
  return { text: tidy((JSON.parse(text) as { reply: string }).reply), model };
}

// ─── NOIT review ─────────────────────────────────────────────────

export interface SessionSummary {
  tenantId: string;
  id: string;
  upn: string;
  startedAt: string;
  updatedAt: string;
  completed: boolean;
  answered: number;
  startHere: string[];
  verdict: string;
  questions: number;
  helpedReplies: number;
  unhelpfulReplies: number;
  rating: boolean | null;
  sentToNoit: boolean;
  emailed: boolean;
  /** Public advisor: the prospect's company and email, when they left them. */
  lead: { name: string; company: string; email: string } | null;
}

export function summarize(s: AdvisorSession): SessionSummary {
  return {
    tenantId: s.tenantId,
    id: s.id,
    upn: s.upn,
    startedAt: s.startedAt,
    updatedAt: s.updatedAt,
    completed: !!s.completedAt,
    answered: Object.keys(s.answers).length,
    startHere: s.result?.path[0]?.options ?? [],
    verdict: s.result?.verdict ?? "",
    questions: s.thread.filter((t) => t.from === "you").length,
    helpedReplies: s.thread.filter((t) => t.rating === "helped").length,
    unhelpfulReplies: s.thread.filter((t) => t.rating === "not_helpful").length,
    rating: s.rating ? s.rating.helped : null,
    sentToNoit: !!s.sentToNoitAt,
    emailed: !!s.emails?.length,
    lead: s.lead ? { name: s.lead.name, company: s.lead.company, email: s.lead.email } : null,
  };
}

/** The most recent sessions across every company, newest first. NOIT staff only (checked by the route). */
export async function listSessions(limit = REVIEW_LIMIT): Promise<SessionSummary[]> {
  const c = await container();
  const names: string[] = [];
  for await (const blob of c.listBlobsFlat({ prefix: "advisor/" })) names.push(blob.name);
  const recent = names
    .map((name) => {
      const m = /^advisor\/([0-9a-f-]{36}|public)\/(.+)\.json$/.exec(name);
      return m && SESSION_RE.test(m[2]) ? { tenantId: m[1], id: m[2] } : null;
    })
    .filter((x): x is { tenantId: string; id: string } => !!x)
    .sort((a, b) => b.id.localeCompare(a.id))
    .slice(0, limit);
  const out: SessionSummary[] = [];
  for (let i = 0; i < recent.length; i += 10) {
    const batch = await Promise.all(recent.slice(i, i + 10).map((r) => readSession(r.tenantId, r.id).catch(() => null)));
    for (const found of batch) if (found) out.push(summarize(found.session));
  }
  return out;
}
