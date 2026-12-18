/**
 * KreweAIM Advisor routes ("Find the right AI"). Every session is saved so
 * NOIT can review and improve the service.
 *
 * Signed in (anyone with a KreweConnect sign in):
 *   POST /api/kreweaim/advisor/sessions                      start a session { answers? }
 *   GET  /api/kreweaim/advisor/sessions/{sessionId}          the caller's own session
 *   POST /api/kreweaim/advisor/sessions/{sessionId}/events   record steps { events, answers?, result? }
 *   POST /api/kreweaim/advisor/sessions/{sessionId}/ask      a typed question { message }
 *   POST /api/kreweaim/advisor/sessions/{sessionId}/rate     { turn, rating } or { helped, note? }
 *   POST /api/kreweaim/advisor/sessions/{sessionId}/email    the conversation, to the caller's own sign in address
 *
 * Public (no sign in; people who are not NOIT clients yet):
 *   POST /api/public/advisor/sessions                        start { answers?, website } -> { ...session, key }
 *   GET|POST /api/public/advisor/sessions/{sessionId}[/events|/ask|/rate]   as above, with header X-Advisor-Key
 *   POST /api/public/advisor/sessions/{sessionId}/contact    { name, company, email, phone?, size?, message?, consent, website }
 *   POST /api/public/advisor/sessions/{sessionId}/email      { email, website } the conversation, to that address
 *
 * NOIT staff only:
 *   GET  /api/kreweaim/advisor/review                        recent sessions, every company and the public page
 *   GET  /api/kreweaim/advisor/review/{sessionTenant}/{sessionId}   one session in full
 *
 * A signed in person reads and writes only sessions they started (tid + oid
 * from their token); a public visitor only the session whose key they hold.
 * There is no limit on sessions or questions. Public routes only slow a
 * visitor down when requests come faster than a person could make them
 * (lib/publicAdvisor.ts).
 *
 * For people at NOIT and its client companies, starting a session also reads
 * what NOIT already knows about them from Graph (lib/advisorProfile.ts): job
 * title, licenses, Intune devices and software, and email and file activity,
 * through CIPP for every tenant CIPP manages. Nobody else gets a lookup.
 */

import { app, type HttpRequest, type HttpResponseInit } from "@azure/functions";
import { AuthError, type CallerContext } from "../lib/authMiddleware";
import { config } from "../lib/config";
import { BadRequestError, NotFoundError, readJsonBody, withAuth, withPublic } from "../lib/http";
import {
  advisorReply,
  cleanAnswers,
  cleanEvents,
  cleanNote,
  cleanResult,
  createSession,
  listSessions,
  MAX_ADVISOR_MESSAGE,
  PUBLIC_TENANT,
  publicSession,
  readOwnSession,
  readSession,
  screenMessage,
  secretWarning,
  updateOwnSession,
  type SessionOwner,
} from "../lib/kreweaimAdvisor";
import { readKnownProfile, type KnownProfile } from "../lib/advisorProfile";
import { cleanEmail, cleanLead, isBot, newVisitorKey, ownerFromRequest, publicOwner, requirePublicAdvisor, spend } from "../lib/publicAdvisor";
import { cippTenant } from "../lib/cippClient";
import { sendTranscript } from "../lib/advisorMail";

const noStore = { "Cache-Control": "no-store" };

function owner(caller: CallerContext): SessionOwner {
  return { tenantId: caller.tenantId, userId: caller.userObjectId, upn: caller.userPrincipalName };
}

/** NOIT and every company it manages (CLIENT_TENANTS or CIPP). Everyone else gets the generic advisor. */
async function isKnownTenant(tenantId: string): Promise<boolean> {
  const t = tenantId.toLowerCase();
  if (t === config.mspTenantId.toLowerCase() || config.clientTenants.some((c) => c.id.toLowerCase() === t)) return true;
  return !!(await cippTenant(t).catch(() => null));
}

async function knownProfile(caller: CallerContext): Promise<KnownProfile | null> {
  if (!caller.userObjectId || !(await isKnownTenant(caller.tenantId))) return null;
  return readKnownProfile(caller.tenantId, caller.userObjectId).catch(() => null);
}

function sessionId(params: Record<string, string>): string {
  const id = params.sessionId;
  if (!id) throw new NotFoundError("Unknown session.");
  return id;
}

// ─── What every session route does, signed in or public ─────────

async function start(o: SessionOwner, body: Record<string, unknown>, known: KnownProfile | null) {
  let session = await createSession(o, known);
  const answers = cleanAnswers(body.answers);
  if (Object.keys(answers).length) {
    session = await updateOwnSession(o, session.id, (s) => {
      s.answers = answers;
    });
  }
  return session;
}

async function logEvents(o: SessionOwner, id: string, body: Record<string, unknown>): Promise<HttpResponseInit> {
  const events = cleanEvents(body.events);
  const answers = body.answers === undefined ? null : cleanAnswers(body.answers);
  const result = body.result === undefined ? undefined : cleanResult(body.result);
  const session = await updateOwnSession(o, id, (s) => {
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
}

/** Check a question before anything is spent on it: empty or too long. There is no limit on how many. */
async function checkQuestion(o: SessionOwner, id: string, body: Record<string, unknown>) {
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) throw new BadRequestError("Type a question first.");
  if (message.length > MAX_ADVISOR_MESSAGE) throw new BadRequestError(`Keep questions under ${MAX_ADVISOR_MESSAGE} characters.`);
  const { session } = await readOwnSession(o, id);
  return { message, session };
}

async function email(o: SessionOwner, id: string, to: string): Promise<HttpResponseInit> {
  const { session } = await readOwnSession(o, id);
  await sendTranscript(session, to, session.tenantId === PUBLIC_TENANT);
  const saved = await updateOwnSession(o, id, (s) => {
    const now = new Date().toISOString();
    s.emails = [...(s.emails ?? []), { to, at: now }].slice(-20);
    s.events.push({ at: now, type: "emailed", detail: to });
  });
  return { status: 200, headers: noStore, jsonBody: publicSession(saved) };
}

async function ask(o: SessionOwner, id: string, message: string, session: Awaited<ReturnType<typeof readOwnSession>>["session"]): Promise<HttpResponseInit> {
  // Passwords, keys and codes never reach the model or the saved log.
  const screened = screenMessage(message);
  if (screened.kinds.length) {
    const saved = await updateOwnSession(o, id, (s) => {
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
    await updateOwnSession(o, id, (s) => {
      s.events.push({ at: new Date().toISOString(), type: "asked", detail: `Not answered (${(err as Error).message}): ${message}`.slice(0, 1500) });
    }).catch(() => undefined);
    throw err;
  }
  const saved = await updateOwnSession(o, id, (s) => {
    const now = new Date().toISOString();
    s.thread.push({ from: "you", text: message, at: now });
    s.thread.push({ from: "advisor", text: reply.text, at: now, model: reply.model });
    s.events.push({ at: now, type: "asked" });
  });
  return { status: 200, headers: noStore, jsonBody: publicSession(saved) };
}

async function rate(o: SessionOwner, id: string, body: Record<string, unknown>): Promise<HttpResponseInit> {
  const session = await updateOwnSession(o, id, (s) => {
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
}

// ─── Signed in ──────────────────────────────────────────────────

app.http("kreweaimAdvisorStart", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions",
  handler: withAuth(async (request, caller) => {
    const session = await start(owner(caller), await readJsonBody(request), await knownProfile(caller));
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
  handler: withAuth(async (request, caller) => logEvents(owner(caller), sessionId(request.params), await readJsonBody(request))),
});

app.http("kreweaimAdvisorAsk", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions/{sessionId}/ask",
  handler: withAuth(async (request, caller) => {
    const o = owner(caller);
    const id = sessionId(request.params);
    const { message, session } = await checkQuestion(o, id, await readJsonBody(request));
    return ask(o, id, message, session);
  }),
});

app.http("kreweaimAdvisorRate", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions/{sessionId}/rate",
  handler: withAuth(async (request, caller) => rate(owner(caller), sessionId(request.params), await readJsonBody(request))),
});

app.http("kreweaimAdvisorEmail", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "kreweaim/advisor/sessions/{sessionId}/email",
  // Only ever to the signed in person's own address, so this cannot send mail to anyone else.
  handler: withAuth(async (request, caller) => email(owner(caller), sessionId(request.params), cleanEmail(caller.userPrincipalName))),
});

// ─── Public: no sign in ─────────────────────────────────────────

const P = "public/advisor/sessions";

app.http("kreweaimPublicAdvisorStart", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: P,
  handler: withPublic(async (request) => {
    requirePublicAdvisor();
    const body = await readJsonBody(request);
    if (isBot(body)) return { status: 204, headers: noStore };
    await spend("start", request);
    const key = newVisitorKey();
    const session = await start(publicOwner(key), body, null);
    return { status: 201, headers: noStore, jsonBody: { ...publicSession(session), key } };
  }),
});

app.http("kreweaimPublicAdvisorSession", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: `${P}/{sessionId}`,
  handler: withPublic(async (request) => {
    requirePublicAdvisor();
    const { session } = await readOwnSession(ownerFromRequest(request), sessionId(request.params));
    return { status: 200, headers: noStore, jsonBody: publicSession(session) };
  }),
});

app.http("kreweaimPublicAdvisorEvents", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: `${P}/{sessionId}/events`,
  handler: withPublic(async (request) => {
    requirePublicAdvisor();
    return logEvents(ownerFromRequest(request), sessionId(request.params), await readJsonBody(request));
  }),
});

app.http("kreweaimPublicAdvisorAsk", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: `${P}/{sessionId}/ask`,
  handler: withPublic(async (request) => {
    requirePublicAdvisor();
    const o = ownerFromRequest(request);
    const id = sessionId(request.params);
    const { message, session } = await checkQuestion(o, id, await readJsonBody(request));
    await spend("ask", request);
    return ask(o, id, message, session);
  }),
});

app.http("kreweaimPublicAdvisorRate", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: `${P}/{sessionId}/rate`,
  handler: withPublic(async (request) => {
    requirePublicAdvisor();
    return rate(ownerFromRequest(request), sessionId(request.params), await readJsonBody(request));
  }),
});

app.http("kreweaimPublicAdvisorContact", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: `${P}/{sessionId}/contact`,
  handler: withPublic(async (request: HttpRequest) => {
    requirePublicAdvisor();
    const o = ownerFromRequest(request);
    const id = sessionId(request.params);
    const body = await readJsonBody(request);
    const { session } = await readOwnSession(o, id);
    // A bot filled the hidden field: answer as if saved, keep nothing.
    if (isBot(body)) return { status: 200, headers: noStore, jsonBody: { ...publicSession(session), leadSaved: true } };
    const lead = cleanLead(body);
    await spend("lead", request);
    const saved = await updateOwnSession(o, id, (s) => {
      s.lead = lead;
      s.sentToNoitAt = lead.at;
      s.events.push({ at: lead.at, type: "lead_saved", detail: lead.company });
    });
    return { status: 200, headers: noStore, jsonBody: publicSession(saved) };
  }),
});

app.http("kreweaimPublicAdvisorEmail", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: `${P}/{sessionId}/email`,
  handler: withPublic(async (request) => {
    requirePublicAdvisor();
    const o = ownerFromRequest(request);
    const id = sessionId(request.params);
    const body = await readJsonBody(request);
    if (isBot(body)) {
      const { session } = await readOwnSession(o, id);
      return { status: 200, headers: noStore, jsonBody: publicSession(session) };
    }
    const to = cleanEmail(body.email);
    await spend("email", request);
    return email(o, id, to);
  }),
});

// ─── NOIT review ─────────────────────────────────────────────────

function requireNoit(caller: CallerContext): void {
  if (!caller.isMspAdmin) throw new AuthError("Advisor activity is reviewed by NOIT staff.", 403);
}

function tenantNames(): Record<string, string> {
  const names: Record<string, string> = { [config.mspTenantId.toLowerCase()]: "NOIT Group", [PUBLIC_TENANT]: "Public advisor" };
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
