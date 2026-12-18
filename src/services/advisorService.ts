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
}

export async function fetchAdvisorReview(): Promise<{ sessions: AdvisorSummary[]; tenants: Record<string, string> }> {
  return (await apiSend("/kreweaim/advisor/review")).json();
}

export async function fetchAdvisorSession(tenantId: string, id: string): Promise<{ session: AdvisorSessionFull; tenantName: string | null }> {
  return (await apiSend(`/kreweaim/advisor/review/${encodeURIComponent(tenantId)}/${encodeURIComponent(id)}`)).json();
}
