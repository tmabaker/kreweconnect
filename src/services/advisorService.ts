/**
 * KreweAIM Advisor API client. A person reads and writes only their own
 * sessions; the review calls answer only for NOIT staff.
 */
import { apiSend } from "./graphService";

export interface AdvisorTurn {
  from: "you" | "advisor";
  text: string;
  at: string;
  rating?: "helped" | "not_helpful";
}

/** What NOIT already knows about a person at a client company (api/src/lib/advisorProfile.ts). */
export interface KnownDevice {
  kind: "computer" | "phone" | "tablet";
  os: string;
  release: string | null;
  manufacturer: string | null;
  model: string | null;
  memoryGb: number | null;
  storageGb: number | null;
  freeGb: number | null;
  arch: string | null;
  lastSeen: string | null;
}

export interface EmailActivity {
  /** Last 30 days. */
  sent: number;
  received: number;
  read: number;
}

export interface Correspondents {
  /** Messages sent in the last 10 days. */
  messages: number;
  /** Of the people written to, the share outside the company (0 to 100). */
  externalShare: number;
  /** Outside domains written to most. Never full addresses. */
  topDomains: Array<{ domain: string; messages: number }>;
}

export interface FileActivity {
  /** Last 30 days. */
  sharePointFiles: number;
  oneDriveFiles: number;
  syncedFiles: number;
  sharedExternally: number;
}

export interface KnownProfile {
  readAt: string;
  /** Where it was read: CIPP (every client tenant) or the KreweConnect app. */
  source?: "cipp" | "app";
  jobTitle: string | null;
  department: string | null;
  licenses: string[];
  microsoft365: boolean;
  desktopOffice: boolean;
  copilotLicense: boolean;
  devices: KnownDevice[];
  aiApps: string[];
  businessApps: string[];
  email?: EmailActivity | null;
  correspondents?: Correspondents | null;
  files?: FileActivity | null;
  gaps: string[];
}

export interface AdvisorSessionView {
  id: string;
  answers: Record<string, string | string[]>;
  thread: AdvisorTurn[];
  rating: { helped: boolean; note: string | null; at: string } | null;
  sentToNoitAt: string | null;
  known: KnownProfile | null;
  /** Public advisor: the visitor has left their contact details. */
  leadSaved?: boolean;
  /** NOIT can email the conversation to the person. */
  canEmail?: boolean;
  /** The last address the conversation was emailed to. */
  emailedTo?: string | null;
}

export type AdvisorEventType =
  | "answered"
  | "step"
  | "completed"
  | "change_answers"
  | "restart"
  | "copy_summary"
  | "sent_to_noit"
  | "resource_click"
  | "view_all_options"
  | "opened_kreweaim";

export interface AdvisorEventIn {
  type: AdvisorEventType;
  detail?: string;
}

export interface AdvisorResultIn {
  path: Array<{ label: string; options: string[] }>;
  scores: Record<string, number>;
  verdict: string;
}

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

async function read(path: string, init?: RequestInit): Promise<AdvisorSessionView> {
  return (await (await apiSend(path, init)).json()) as AdvisorSessionView;
}

const S = "/kreweaim/advisor/sessions";

export const startAdvisorSession = (answers: Record<string, unknown>) => read(S, post({ answers }));
export const getAdvisorSession = (id: string) => read(`${S}/${encodeURIComponent(id)}`);
export const logAdvisorEvents = (id: string, events: AdvisorEventIn[], answers?: Record<string, unknown>, result?: AdvisorResultIn | null) =>
  read(`${S}/${encodeURIComponent(id)}/events`, post({ events, ...(answers ? { answers } : {}), ...(result !== undefined ? { result } : {}) }));
export const askAdvisor = (id: string, message: string) => read(`${S}/${encodeURIComponent(id)}/ask`, post({ message }));
export const rateAdvisorReply = (id: string, turn: number, rating: "helped" | "not_helpful") =>
  read(`${S}/${encodeURIComponent(id)}/rate`, post({ turn, rating }));
export const rateAdvisor = (id: string, helped: boolean, note: string) => read(`${S}/${encodeURIComponent(id)}/rate`, post({ helped, note }));
/** Signed in: always to the person's own work address. */
export const emailAdvisor = (id: string) => read(`${S}/${encodeURIComponent(id)}/email`, post({}));

/** The calls the advisor page makes, for a signed in person or a public visitor. */
export interface AdvisorClient {
  /** sessionStorage key for this tab's session. */
  storageKey: string;
  start(answers: Record<string, unknown>): Promise<AdvisorSessionView>;
  get(id: string): Promise<AdvisorSessionView>;
  events(id: string, events: AdvisorEventIn[], answers?: Record<string, unknown>, result?: AdvisorResultIn | null): Promise<AdvisorSessionView>;
  ask(id: string, message: string): Promise<AdvisorSessionView>;
  rateReply(id: string, turn: number, rating: "helped" | "not_helpful"): Promise<AdvisorSessionView>;
  rate(id: string, helped: boolean, note: string): Promise<AdvisorSessionView>;
  /** Email the conversation. Members get it at their work address; a public visitor types one. */
  email(id: string, to?: string): Promise<AdvisorSessionView>;
  /** Members: the address is their sign in, so the page does not ask for one. */
  asksForAddress: boolean;
}

export const memberAdvisorClient: AdvisorClient = {
  storageKey: "kc.aimAdvisor.session",
  start: startAdvisorSession,
  get: getAdvisorSession,
  events: logAdvisorEvents,
  ask: askAdvisor,
  rateReply: rateAdvisorReply,
  rate: rateAdvisor,
  email: (id) => emailAdvisor(id),
  asksForAddress: false,
};

// ─── Public advisor: no sign in ──────────────────────────────────

const API_BASE = import.meta.env.VITE_API_BASE_URL || "/api";
const PS = "/public/advisor/sessions";
const PUBLIC_KEY = "kc.aimAdvisor.publicKey";

/**
 * The keys that own this tab's public sessions, by session id. They never
 * leave the tab except to this site's API. Keyed by id so two sessions
 * started at once (a fast reload, React's double effect in development) can
 * never pair one session's id with another's key.
 */
const memoryKeys: Record<string, string> = {};

function visitorKey(id: string): string {
  try {
    const stored = JSON.parse(sessionStorage.getItem(PUBLIC_KEY) || "{}") as Record<string, string>;
    return stored[id] ?? memoryKeys[id] ?? "";
  } catch {
    return memoryKeys[id] ?? "";
  }
}

function rememberKey(id: string, key: string) {
  memoryKeys[id] = key;
  try {
    let stored: Record<string, string> = {};
    try {
      const parsed = JSON.parse(sessionStorage.getItem(PUBLIC_KEY) || "{}");
      if (parsed && typeof parsed === "object") stored = parsed;
    } catch {
      stored = {};
    }
    // Keep the last few: a tab only ever needs its current session.
    const entries = Object.entries({ ...stored, [id]: key }).slice(-5);
    sessionStorage.setItem(PUBLIC_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage blocked: the key lives in memory for this visit.
  }
}

async function publicCall(id: string, path: string, init: RequestInit = {}): Promise<AdvisorSessionView> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${PS}${id ? `/${encodeURIComponent(id)}` : ""}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), "X-Advisor-Key": id ? visitorKey(id) : "" },
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw { code: "network_error", message: "Could not reach the advisor. Check your connection and try again.", statusCode: 0 };
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw { code: body?.code || "api_error", message: body?.message || "The advisor could not do that just now.", statusCode: response.status };
  return body as AdvisorSessionView;
}

export interface LeadIn {
  name: string;
  company: string;
  email: string;
  phone: string;
  size: string;
  message: string;
  consent: boolean;
  /** The hidden field: always empty from a person. */
  website: string;
}

export const COMPANY_SIZES = ["1 to 10", "11 to 50", "51 to 200", "More than 200"];

export const publicAdvisorClient: AdvisorClient & { contact(id: string, lead: LeadIn): Promise<AdvisorSessionView> } = {
  storageKey: "kc.aimAdvisor.publicSession",
  start: async (answers) => {
    const view = (await publicCall("", "", post({ answers, website: "" }))) as AdvisorSessionView & { key?: string };
    if (view.key) rememberKey(view.id, view.key);
    return view;
  },
  get: (id) => publicCall(id, ""),
  events: (id, events, answers, result) =>
    publicCall(id, "/events", post({ events, ...(answers ? { answers } : {}), ...(result !== undefined ? { result } : {}) })),
  ask: (id, message) => publicCall(id, "/ask", post({ message })),
  rateReply: (id, turn, rating) => publicCall(id, "/rate", post({ turn, rating })),
  rate: (id, helped, note) => publicCall(id, "/rate", post({ helped, note })),
  email: (id, to) => publicCall(id, "/email", post({ email: to ?? "", website: "" })),
  asksForAddress: true,
  contact: (id, lead) => publicCall(id, "/contact", post(lead)),
};

// ─── NOIT review ─────────────────────────────────────────────────

export interface AdvisorSummary {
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
  emailed?: boolean;
  lead: { name: string; company: string; email: string } | null;
}

export interface AdvisorSessionFull {
  id: string;
  tenantId: string;
  upn: string;
  startedAt: string;
  updatedAt: string;
  answers: Record<string, string | string[]>;
  result: AdvisorResultIn | null;
  completedAt: string | null;
  sentToNoitAt: string | null;
  rating: { helped: boolean; note: string | null; at: string } | null;
  thread: Array<AdvisorTurn & { model?: string }>;
  events: Array<{ at: string; type: string; detail?: string }>;
  known?: KnownProfile | null;
  emails?: Array<{ to: string; at: string }>;
  lead?: { name: string; company: string; email: string; phone: string | null; size: string | null; message: string | null; at: string } | null;
}

export async function fetchAdvisorReview(): Promise<{ sessions: AdvisorSummary[]; tenants: Record<string, string> }> {
  return (await apiSend("/kreweaim/advisor/review")).json();
}

export async function fetchAdvisorSession(tenantId: string, id: string): Promise<{ session: AdvisorSessionFull; tenantName: string | null }> {
  return (await apiSend(`/kreweaim/advisor/review/${encodeURIComponent(tenantId)}/${encodeURIComponent(id)}`)).json();
}
