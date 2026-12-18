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

export interface KnownProfile {
  readAt: string;
  jobTitle: string | null;
  department: string | null;
  licenses: string[];
  microsoft365: boolean;
  desktopOffice: boolean;
  copilotLicense: boolean;
  devices: KnownDevice[];
  aiApps: string[];
  businessApps: string[];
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
  turnsLeft: number;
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
}

export const memberAdvisorClient: AdvisorClient = {
  storageKey: "kc.aimAdvisor.session",
  start: startAdvisorSession,
  get: getAdvisorSession,
  events: logAdvisorEvents,
  ask: askAdvisor,
  rateReply: rateAdvisorReply,
  rate: rateAdvisor,
};

// ─── Public advisor: no sign in ──────────────────────────────────

const API_BASE = import.meta.env.VITE_API_BASE_URL || "/api";
const PS = "/public/advisor/sessions";
const PUBLIC_KEY = "kc.aimAdvisor.publicKey";

/** The key that owns this tab's public session. It never leaves the tab except to this site's API. */
function visitorKey(): string {
  try {
    return sessionStorage.getItem(PUBLIC_KEY) ?? "";
  } catch {
    return memoryKey;
  }
}
let memoryKey = "";

async function publicCall(path: string, init: RequestInit = {}): Promise<AdvisorSessionView> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${PS}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), "X-Advisor-Key": visitorKey() },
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
    const view = (await publicCall("", post({ answers, website: "" }))) as AdvisorSessionView & { key?: string };
    if (view.key) {
      memoryKey = view.key;
      try {
        sessionStorage.setItem(PUBLIC_KEY, view.key);
      } catch {
        // Storage blocked: the key lives in memory for this visit.
      }
    }
    return view;
  },
  get: (id) => publicCall(`/${encodeURIComponent(id)}`),
  events: (id, events, answers, result) =>
    publicCall(`/${encodeURIComponent(id)}/events`, post({ events, ...(answers ? { answers } : {}), ...(result !== undefined ? { result } : {}) })),
  ask: (id, message) => publicCall(`/${encodeURIComponent(id)}/ask`, post({ message })),
  rateReply: (id, turn, rating) => publicCall(`/${encodeURIComponent(id)}/rate`, post({ turn, rating })),
  rate: (id, helped, note) => publicCall(`/${encodeURIComponent(id)}/rate`, post({ helped, note })),
  contact: (id, lead) => publicCall(`/${encodeURIComponent(id)}/contact`, post(lead)),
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
  lead?: { name: string; company: string; email: string; phone: string | null; size: string | null; message: string | null; at: string } | null;
}

export async function fetchAdvisorReview(): Promise<{ sessions: AdvisorSummary[]; tenants: Record<string, string> }> {
  return (await apiSend("/kreweaim/advisor/review")).json();
}

export async function fetchAdvisorSession(tenantId: string, id: string): Promise<{ session: AdvisorSessionFull; tenantName: string | null }> {
  return (await apiSend(`/kreweaim/advisor/review/${encodeURIComponent(tenantId)}/${encodeURIComponent(id)}`)).json();
}
