/**
 * "My Work": an employee's own goals, reviews and training from their company's
 * KreweWorks portal. The KreweConnect API relays each call with the signed-in
 * person's verified Microsoft identity; the portal answers only with that
 * person's own records. Nothing here can name another person.
 */
import { apiSend } from "./graphService";

const useBackendApi = import.meta.env.VITE_USE_BACKEND_API === "true";

export interface Checkin { at: string; byName: string; value: string; note: string; self: boolean }
export interface Goal {
  id: string; name: string; description: string; category: string; unit: string; target: string;
  periodStart: string; periodEnd: string; status: string; checkins: Checkin[];
}
export interface ReviewSummary {
  id: string; typeLabel: string; reviewerName: string; dueDate: string; meetingAt: string;
  status: string; statusLabel: string; selfReview: boolean; selfSubmitted: boolean;
}
export interface Rating { key: string; label: string; target: string; actual: string; rating: number | null; comment: string }
export interface Review extends ReviewSummary {
  meetingLocation?: string; ratings: Rating[]; overall: number | null; strengths: string; development: string;
  comments: string; nextSteps: string; selfAssessment?: { text: string; submittedAt: string } | null;
  acknowledgment?: { at: string; comment: string } | null;
}
export interface ReviewDetail {
  review: Review; actions: string[]; scale: Array<{ value: number; label: string }>; acknowledgmentText: string;
}
export interface Assignment {
  id: string; courseTitle: string; sessionId: string; dueDate: string; status: string; displayStatus: string;
  statusLabel: string; credits: number; note: string; completedOn: string;
  evidence: { name: string; size: number } | null;
}
export interface Session { id: string; title: string; start: string; end: string; location: string; instructor: string }
export interface MyWork {
  available: boolean;
  reason?: "no_portal" | "no_record";
  message?: string;
  person?: { name: string; title: string; department: string; managerName: string } | null;
  features?: { performance: boolean; training: boolean };
  goals?: Goal[];
  reviews?: ReviewSummary[];
  assignments?: Assignment[];
  upcomingSessions?: Session[];
  creditsThisYear?: number;
}
export interface EvaluationSummary {
  id: string; personName: string; personTitle: string; formLabel: string; cycleName: string; dueDate: string;
  status: string; statusLabel: string; overdue: boolean; cycleOpen: boolean;
}
export interface EvaluationQuestion {
  key: string; text: string; help: string; kind: "choice" | "text"; options: string[]; comment: boolean; required: boolean; section: string;
}
export type Answers = Record<string, { value: string; comment?: string }>;
export interface EvaluationDetail {
  evaluation: EvaluationSummary & { answers: Answers; submittedAt: string; form: { label: string; intro: string; questions: EvaluationQuestion[] } | null };
  cycle: { name: string; dueDate: string; instructions: string } | null;
  canAnswer: boolean;
}
export interface MyWorkConfig {
  client?: { name: string };
  training: { creditLabel: string; requireVerification: boolean; maxEvidenceBytes: number } | null;
}

async function send<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await apiSend(`/me/work/${path}`, init);
  return (await response.json()) as T;
}
const post = <T,>(path: string, body: unknown, method = "POST") =>
  send<T>(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

export async function fetchMyWork(): Promise<MyWork> {
  if (!useBackendApi) return { available: false, reason: "no_portal" };
  return send<MyWork>("my");
}
export const fetchMyWorkConfig = () => send<MyWorkConfig>("config");
export const fetchReview = (id: string) => send<ReviewDetail>(`performance/reviews/${encodeURIComponent(id)}`);
export const reviewAction = (id: string, action: "self_assess" | "acknowledge", body: { text?: string; comment?: string }) =>
  post<{ review: Review; actions: string[] }>(`performance/reviews/${encodeURIComponent(id)}/actions/${action}`, body);
export const fetchMyEvaluations = (state: "open" | "all" = "open") =>
  send<{ value: EvaluationSummary[] }>(`evaluations/mine?state=${state}`);
export const fetchEvaluation = (id: string) => send<EvaluationDetail>(`evaluations/item/${encodeURIComponent(id)}`);
export const saveEvaluation = (id: string, answers: Answers, submit: boolean) =>
  post<{ evaluation: EvaluationDetail["evaluation"] }>(`evaluations/item/${encodeURIComponent(id)}/answers`, { answers, submit });
export const checkInGoal = (id: string, value: string, note: string) =>
  post<{ goal: Goal }>(`performance/goals/${encodeURIComponent(id)}`, { checkin: { value, note } }, "PATCH");

export async function completeAssignment(
  id: string,
  body: { completedOn?: string; note?: string; file?: File | null },
): Promise<{ assignment: Assignment }> {
  let evidence: { name: string; contentType: string; dataBase64: string } | undefined;
  if (body.file) {
    evidence = { name: body.file.name, contentType: body.file.type || "application/octet-stream", dataBase64: await toBase64(body.file) };
  }
  return post(`training/assignments/${encodeURIComponent(id)}/complete`, { completedOn: body.completedOn, note: body.note, evidence });
}

/** Downloads go through the authenticated API (a plain link cannot carry the token). */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const response = await apiSend(`/me/work/${path}`);
  const blob = await response.blob();
  const match = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = match ? match[1] : fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
