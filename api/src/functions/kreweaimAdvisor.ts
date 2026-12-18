/**
 * KreweAIM Advisor routes ("Find the right AI"). Open to everyone signed in;
 * every session is saved so NOIT can review and improve the service.
 *
 *   POST /api/kreweaim/advisor/sessions                      start a session { answers? }
 *   GET  /api/kreweaim/advisor/sessions/{sessionId}          the caller's own session
 *   POST /api/kreweaim/advisor/sessions/{sessionId}/events   record steps { events, answers?, result? }
 *   POST /api/kreweaim/advisor/sessions/{sessionId}/ask      a typed question { message }
 *   POST /api/kreweaim/advisor/sessions/{sessionId}/rate     { turn, rating } or { helped, note? }
 *
 *   GET  /api/kreweaim/advisor/review                        NOIT: recent sessions, every company
 *   GET  /api/kreweaim/advisor/review/{sessionTenant}/{sessionId}   NOIT: one session in full
 *
 * A person reads and writes only sessions they started (tid + oid from their
 * token). The review routes refuse anyone outside NOIT.
 *
 * For people at NOIT and its client companies, starting a session also reads
 * what NOIT already knows about them from Graph (lib/advisorProfile.ts): job
 * title, licenses, their Intune devices and notable software. People at any
 * other company get the generic advisor and Graph is never called.
 */

import { app } from "@azure/functions";
import { AuthError, type CallerContext } from "../lib/authMiddleware";
import { config } from "../lib/config";
import { BadRequestError, readJsonBody, withAuth } from "../lib/http";
import {
  advisorReply,
  cleanAnswers,
  cleanEvents,
  cleanNote,
  cleanResult,
  createSession,
  listSessions,
  MAX_ADVISOR_MESSAGE,
  MAX_ADVISOR_TURNS,
  publicSession,
  readOwnSession,
  readSession,
  screenMessage,
  secretWarning,
  updateOwnSession,
  type SessionOwner,
} from "../lib/kreweaimAdvisor";
import { NotFoundError } from "../lib/http";
import { readKnownProfile, type KnownProfile } from "../lib/advisorProfile";

const noStore = { "Cache-Control": "no-store" };

function owner(caller: CallerContext): SessionOwner {
  return { tenantId: caller.tenantId, userId: caller.userObjectId, upn: caller.userPrincipalName };
}

/** NOIT and its client companies: the tenants whose systems NOIT manages. Everyone else gets the generic advisor. */
function isKnownTenant(tenantId: string): boolean {
  const t = tenantId.toLowerCase();
  return t === config.mspTenantId.toLowerCase() || config.clientTenants.some((c) => c.id.toLowerCase() === t);
}

async function knownProfile(caller: CallerContext): Promise<KnownProfile | null> {
  if (!isKnownTenant(caller.tenantId) || !caller.userObjectId) return null;
  return readKnownProfile(caller.tenantId, caller.userObjectId).catch(() => null);
}

function sessionId(params: Record<string, string>): string {
  const id = params.sessionId;
  if (!id) throw new NotFoundError("Unknown session.");
  return id;
}

app.http("kreweaimAdvisorStart", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions",
  handler: withAuth(async (request, caller) => {
    const body = await readJsonBody(request);
    let session = await createSession(owner(caller), await knownProfile(caller));
    const answers = cleanAnswers(body.answers);
    if (Object.keys(answers).length) {
      session = await updateOwnSession(owner(caller), session.id, (s) => {
        s.answers = answers;
      });
    }
    return { status: 201, headers: noStore, jsonBody: publicSession(session) };
  }),
});

app.http("kreweaimAdvisorSession", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions/{sessionId}",
  handler: withAuth(async (request, caller) => {
    const { session } = await readOwnSession(owner(caller), sessionId(request.params));
    return { status: 200, headers: noStore, jsonBody: publicSession(session) };
  }),
});

app.http("kreweaimAdvisorEvents", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions/{sessionId}/events",
  handler: withAuth(async (request, caller) => {
    const body = await readJsonBody(request);
    const events = cleanEvents(body.events);
    const answers = body.answers === undefined ? null : cleanAnswers(body.answers);
    const result = body.result === undefined ? undefined : cleanResult(body.result);
    const session = await updateOwnSession(owner(caller), sessionId(request.params), (s) => {
      const now = new Date().toISOString();
      for (const e of events) {
        s.events.push({ at: now, ...e });
        if (e.type === "completed" && !s.completedAt) s.completedAt = now;
        if (e.type === "sent_to_noit") s.sentToNoitAt = now;
        if (e.type === "restart") {
          s.completedAt = null;
          s.result = null;
        }
      }
      if (answers) s.answers = answers;
      if (result !== undefined) s.result = result;
    });
    return { status: 200, headers: noStore, jsonBody: publicSession(session) };
  }),
});

app.http("kreweaimAdvisorAsk", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions/{sessionId}/ask",
  handler: withAuth(async (request, caller) => {
    const body = await readJsonBody(request);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) throw new BadRequestError("Type a question first.");
    if (message.length > MAX_ADVISOR_MESSAGE) throw new BadRequestError(`Keep questions under ${MAX_ADVISOR_MESSAGE} characters.`);
    const id = sessionId(request.params);
    const { session } = await readOwnSession(owner(caller), id);
    if (session.thread.filter((t) => t.from === "you").length >= MAX_ADVISOR_TURNS) {
      throw new BadRequestError("This session has reached its question limit. Start over for a fresh one, or send your summary to NOIT Group.");
    }
    // Passwords, keys and codes never reach the model or the saved log.
    const screened = screenMessage(message);
    if (screened.kinds.length) {
      const saved = await updateOwnSession(owner(caller), id, (s) => {
        const now = new Date().toISOString();
        s.thread.push({ from: "you", text: screened.text, at: now });
        s.thread.push({ from: "advisor", text: secretWarning(screened.kinds), at: now, model: "secret-guard" });
        s.events.push({ at: now, type: "secret_blocked", detail: screened.kinds.join(", ") });
      });
      return { status: 200, headers: noStore, jsonBody: { ...publicSession(saved), blocked: screened.kinds } };
    }
    let reply: { text: string; model: string };
    try {
      reply = await advisorReply(session, message);
    } catch (err) {
      // The question still counts as activity, so record it before the error goes back.
      await updateOwnSession(owner(caller), id, (s) => {
        s.events.push({ at: new Date().toISOString(), type: "asked", detail: `Not answered (${(err as Error).message}): ${message}`.slice(0, 1500) });
      }).catch(() => undefined);
      throw err;
    }
    const saved = await updateOwnSession(owner(caller), id, (s) => {
      const now = new Date().toISOString();
      s.thread.push({ from: "you", text: message, at: now });
      s.thread.push({ from: "advisor", text: reply.text, at: now, model: reply.model });
      s.events.push({ at: now, type: "asked" });
    });
    return { status: 200, headers: noStore, jsonBody: publicSession(saved) };
  }),
});

app.http("kreweaimAdvisorRate", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions/{sessionId}/rate",
  handler: withAuth(async (request, caller) => {
    const body = await readJsonBody(request);
    const session = await updateOwnSession(owner(caller), sessionId(request.params), (s) => {
      const now = new Date().toISOString();
      if (typeof body.turn === "number") {
        const turn = s.thread[body.turn];
        if (!turn || turn.from !== "advisor") throw new BadRequestError("That reply was not found.");
        if (body.rating !== "helped" && body.rating !== "not_helpful") throw new BadRequestError("rating must be helped or not_helpful.");
        turn.rating = body.rating;
        s.events.push({ at: now, type: "rated", detail: `reply ${body.turn}: ${body.rating}` });
        return;
      }
      if (typeof body.helped !== "boolean") throw new BadRequestError("Say whether the advisor helped.");
      s.rating = { helped: body.helped, note: cleanNote(body.note), at: now };
      s.events.push({ at: now, type: "rated", detail: `overall: ${body.helped ? "helped" : "did not help"}` });
    });
    return { status: 200, headers: noStore, jsonBody: publicSession(session) };
  }),
});

// ─── NOIT review ─────────────────────────────────────────────────

function requireNoit(caller: CallerContext): void {
  if (!caller.isMspAdmin) throw new AuthError("Advisor activity is reviewed by NOIT staff.", 403);
}

function tenantNames(): Record<string, string> {
  const names: Record<string, string> = { [config.mspTenantId.toLowerCase()]: "NOIT Group" };
  for (const t of config.clientTenants) names[t.id.toLowerCase()] = t.name;
  return names;
}

app.http("kreweaimAdvisorReview", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/review",
  handler: withAuth(async (_request, caller) => {
    requireNoit(caller);
    return { status: 200, headers: noStore, jsonBody: { sessions: await listSessions(), tenants: tenantNames() } };
  }),
});

app.http("kreweaimAdvisorReviewSession", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/review/{sessionTenant}/{sessionId}",
  handler: withAuth(async (request, caller) => {
    requireNoit(caller);
    const found = await readSession(request.params.sessionTenant ?? "", sessionId(request.params));
    if (!found) throw new NotFoundError("Unknown session.");
    return { status: 200, headers: noStore, jsonBody: { session: found.session, tenantName: tenantNames()[found.session.tenantId] ?? null } };
  }),
});
