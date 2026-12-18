// KreweAIM Advisor routes end to end against Azurite (local Blob storage).
// Auth and the Claude call are stubbed; storage, isolation, the activity log
// and the route wiring are real.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const net = require("node:net");
const Module = require("node:module");

const MSP = "11111111-1111-4111-8111-111111111111";
const ACME = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

process.env.MSP_TENANT_ID = MSP;
process.env.CLIENT_TENANTS = JSON.stringify([{ id: ACME, name: "Acme Homes" }, { id: OTHER, name: "Other Co" }]);
process.env.NO_PROXY = "127.0.0.1,localhost";
process.env.no_proxy = "127.0.0.1,localhost";
process.env.ANTHROPIC_API_KEY = "test-key";

const routes = {};
const realLoad = Module._load;
Module._load = function (request) {
  if (request === "@azure/functions") {
    return { app: { http: (_name, opts) => { routes[opts.route] = opts; } } };
  }
  return realLoad.apply(this, arguments);
};

const auth = require("../dist/src/lib/authMiddleware.js");
let currentCaller = null;
auth.authenticate = async () => {
  if (!currentCaller) throw new auth.AuthError("no caller");
  return currentCaller;
};
const staff = { tenantId: MSP, isMspAdmin: true, canManageUsers: true, userObjectId: "aaaaaaaa-0000-4000-8000-000000000001", userPrincipalName: "tech@noit.test" };
const pat = { tenantId: ACME, isMspAdmin: false, canManageUsers: false, userObjectId: "bbbbbbbb-0000-4000-8000-000000000002", userPrincipalName: "pat@acme.test" };
const sam = { tenantId: ACME, isMspAdmin: false, canManageUsers: false, userObjectId: "cccccccc-0000-4000-8000-000000000003", userPrincipalName: "sam@acme.test" };

// Stub the model: record what it was told, answer with a dash so tidy() is exercised.
const coach = require("../dist/src/lib/kreweaimCoach.js");
const asked = [];
let failNext = false;
coach.callClaudeWithModel = async (system, user) => {
  asked.push({ system, user });
  if (failNext) {
    failNext = false;
    const { ServiceUnavailableError } = require("../dist/src/lib/http.js");
    throw new ServiceUnavailableError("KreweAIM coaching is busy. Try again shortly.");
  }
  return { text: JSON.stringify({ reply: "Start with Copilot Chat — it is already yours." }), model: "test-model" };
};

// Stub what NOIT knows from Graph: a Windows 10 laptop with little memory and ChatGPT installed.
const profile = require("../dist/src/lib/advisorProfile.js");
const profileReads = [];
profile.readKnownProfile = async (tenantId, userId) => {
  profileReads.push({ tenantId, userId });
  return {
    readAt: new Date().toISOString(),
    jobTitle: "Service Advisor",
    department: "Service",
    ...profile.readLicenses(["SPB"]),
    devices: [profile.readDevice({ operatingSystem: "Windows", osVersion: "10.0.19045.5000", manufacturer: "Dell", model: "Latitude 5490", physicalMemoryInBytes: 4 * 1024 ** 3 })],
    ...profile.readApps(["OpenAI.ChatGPT-Desktop", "QuickBooks Desktop Pro 2024"]),
    gaps: [],
  };
};

// CIPP: by default it manages no extra companies; a test adds one.
const cipp = require("../dist/src/lib/cippClient.js");
const cippManaged = new Map();
cipp.cippTenant = async (id) => cippManaged.get(String(id).toLowerCase()) ?? null;

// Mail: record what would be sent instead of calling Graph.
const mail = require("../dist/src/lib/advisorMail.js");
const realSendTranscript = mail.sendTranscript;
const sent = [];
mail.sendTranscript = async (session, to, publicPage) => {
  sent.push({ to, publicPage, ...mail.transcriptText(session, publicPage) });
};

require("../dist/src/functions/kreweaimAdvisor.js");
const advisor = require("../dist/src/lib/kreweaimAdvisor.js");

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const AZURITE = join(__dirname, "..", "..", "node_modules", ".bin", "azurite-blob");
let azurite;
let dataDir;
test.before(async () => {
  const port = await freePort();
  dataDir = mkdtempSync(join(tmpdir(), "azurite-"));
  azurite = spawn(AZURITE, ["--blobHost", "127.0.0.1", "--blobPort", String(port), "--location", dataDir, "--silent", "--skipApiVersionCheck"], {
    stdio: "ignore",
  });
  process.env.KREWEAIM_STORAGE_CONNECTION =
    "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;" +
    "AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;" +
    `BlobEndpoint=http://127.0.0.1:${port}/devstoreaccount1;`;
  for (let i = 0; i < 50; i++) {
    const ok = await new Promise((resolve) => {
      const sock = net.connect(port, "127.0.0.1", () => { sock.end(); resolve(true); });
      sock.on("error", () => resolve(false));
    });
    if (ok) break;
    await new Promise((r) => setTimeout(r, 100));
  }
});

test.after(async () => {
  if (azurite && azurite.exitCode === null) {
    const exited = new Promise((resolve) => azurite.once("exit", resolve));
    azurite.kill();
    await exited;
  }
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function call(route, { method = "POST", caller = pat, params = {}, body, headers = {} } = {}) {
  currentCaller = caller;
  const request = {
    method,
    params,
    query: new URLSearchParams(),
    headers: new Headers(headers),
    json: async () => {
      if (body === undefined) throw new Error("no body");
      return body;
    },
  };
  const res = await routes[route].handler(request, { error() {}, log() {} });
  return { status: res.status ?? 200, body: res.jsonBody };
}

const S = "kreweaim/advisor/sessions";
const one = (id) => ({ sessionId: id });
let patSession;

test("a session starts on open and logs every step, answer and the path shown", async () => {
  const started = await call(S, { body: {} });
  assert.equal(started.status, 201);
  patSession = started.body.id;
  assert.match(patSession, /^\d{8}T\d{6}Z-[0-9a-f]{12}$/);
  assert.equal("turnsLeft" in started.body, false, "there is no question limit");

  const answers = { scope: "company", microsoft: "m365", tasks: ["write", "automate"] };
  const result = { path: [{ label: "Start here", options: ["copilot_chat"] }], scores: { copilot_chat: 85.4 }, verdict: "business" };
  const r = await call(`${S}/{sessionId}/events`, {
    params: one(patSession),
    body: {
      events: [{ type: "answered", detail: "scope=company" }, { type: "completed" }, { type: "resource_click", detail: "https://openclaw.ai/" }, { type: "not_a_type" }],
      answers,
      result,
    },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.answers, answers);

  const full = await advisor.readSession(ACME, patSession);
  assert.deepEqual(full.session.events.map((e) => e.type), ["opened", "answered", "completed", "resource_click"]);
  assert.ok(full.session.completedAt);
  assert.equal(full.session.result.scores.copilot_chat, 85);
  assert.equal(full.session.upn, "pat@acme.test");
});

test("typed questions are answered from NOIT guidance and the person's answers, and both sides are saved", async () => {
  const r = await call(`${S}/{sessionId}/ask`, { params: one(patSession), body: { message: "Should I just buy ChatGPT Plus for myself?" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.thread.length, 2);
  assert.equal(r.body.thread[0].text, "Should I just buy ChatGPT Plus for myself?");
  assert.equal(r.body.thread[1].text, "Start with Copilot Chat, it is already yours.", "writing rules applied");

  const { system, user } = asked.at(-1);
  assert.match(system, /Never recommend or excuse a personal subscription/);
  assert.match(system, /NVIDIA NemoClaw/);
  assert.match(user, /Email and files live in: m365/);
  assert.match(user, /Job title: Service Advisor, Service/);
  assert.match(user, /Their computer: Windows 10, Dell Latitude 5490, 4 GB memory/);
  assert.match(user, /AI apps already installed: ChatGPT/);
  assert.match(system, /Never suggest anything their computer will not run easily/);
  assert.doesNotMatch(user, /pat@acme\.test/, "the model never sees who is asking");

  const full = await advisor.readSession(ACME, patSession);
  assert.equal(full.session.thread[1].model, "test-model");
});

test("a question the advisor could not answer is still logged", async () => {
  failNext = true;
  const r = await call(`${S}/{sessionId}/ask`, { params: one(patSession), body: { message: "What about Grok?" } });
  assert.equal(r.status, 503);
  const full = await advisor.readSession(ACME, patSession);
  const last = full.session.events.at(-1);
  assert.equal(last.type, "asked");
  assert.match(last.detail, /Not answered .*What about Grok\?/);
  assert.equal(full.session.thread.length, 2, "no half answered turn in the thread");
});

test("questions are checked for length and empty text", async () => {
  assert.equal((await call(`${S}/{sessionId}/ask`, { params: one(patSession), body: { message: "  " } })).status, 400);
  assert.equal((await call(`${S}/{sessionId}/ask`, { params: one(patSession), body: { message: "x".repeat(1001) } })).status, 400);
});

test("replies and the whole session can be rated", async () => {
  const reply = await call(`${S}/{sessionId}/rate`, { params: one(patSession), body: { turn: 1, rating: "helped" } });
  assert.equal(reply.body.thread[1].rating, "helped");
  assert.equal((await call(`${S}/{sessionId}/rate`, { params: one(patSession), body: { turn: 0, rating: "helped" } })).status, 400);
  const overall = await call(`${S}/{sessionId}/rate`, { params: one(patSession), body: { helped: false, note: "Wanted prices." } });
  assert.deepEqual([overall.body.rating.helped, overall.body.rating.note], [false, "Wanted prices."]);
});

test("a person can never open or write someone else's session", async () => {
  assert.equal((await call(`${S}/{sessionId}`, { method: "GET", caller: sam, params: one(patSession) })).status, 404);
  assert.equal((await call(`${S}/{sessionId}/events`, { caller: sam, params: one(patSession), body: { events: [] } })).status, 404);
  assert.equal((await call(`${S}/{sessionId}/ask`, { caller: sam, params: one(patSession), body: { message: "hi" } })).status, 404);
  assert.equal((await call(`${S}/{sessionId}`, { method: "GET", params: one("../../learners/x") })).status, 404);
  assert.equal((await call(`${S}/{sessionId}`, { method: "GET", params: one(patSession) })).status, 200);
});

test("only NOIT staff can review activity, across every company", async () => {
  await call(S, { caller: sam, body: { answers: { scope: "me" } } });
  assert.equal((await call("kreweaim/advisor/review", { method: "GET", caller: pat })).status, 403);
  assert.equal((await call("kreweaim/advisor/review/{sessionTenant}/{sessionId}", { method: "GET", caller: pat, params: { sessionTenant: ACME, sessionId: patSession } })).status, 403);

  const list = await call("kreweaim/advisor/review", { method: "GET", caller: staff });
  assert.equal(list.status, 200);
  assert.equal(list.body.sessions.length, 2);
  assert.equal(list.body.tenants[ACME], "Acme Homes");
  const mine = list.body.sessions.find((s) => s.id === patSession);
  assert.deepEqual(
    { completed: mine.completed, questions: mine.questions, helped: mine.helpedReplies, rating: mine.rating, startHere: mine.startHere },
    { completed: true, questions: 1, helped: 1, rating: false, startHere: ["copilot_chat"] }
  );

  const detail = await call("kreweaim/advisor/review/{sessionTenant}/{sessionId}", { method: "GET", caller: staff, params: { sessionTenant: ACME, sessionId: patSession } });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.tenantName, "Acme Homes");
  assert.equal(detail.body.session.thread.length, 2);
});

test("sending to NOIT and starting over are recorded", async () => {
  await call(`${S}/{sessionId}/events`, { params: one(patSession), body: { events: [{ type: "sent_to_noit" }, { type: "restart" }], answers: {} } });
  const full = await advisor.readSession(ACME, patSession);
  assert.ok(full.session.sentToNoitAt);
  assert.equal(full.session.completedAt, null);
  assert.equal(full.session.result, null);
  assert.deepEqual(full.session.answers, {});
});

test("a password or key in a question never reaches the model or the saved log", async () => {
  const key = ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");
  const before = asked.length;
  const r = await call(`${S}/{sessionId}/ask`, {
    params: one(patSession),
    body: { message: `Can Claude read our S3 bucket with ${key} and password: Bayou#2026?` },
  });
  assert.equal(r.status, 200);
  assert.equal(asked.length, before, "the model was not called");
  assert.deepEqual(r.body.blocked, ["access_key", "password"]);
  const [you, reply] = r.body.thread.slice(-2);
  assert.equal(you.text, "Can Claude read our S3 bucket with [removed] and password: [removed]?");
  assert.match(reply.text, /change it today/);
  assert.match(reply.text, /NOIT Group connects it the safe way/);

  const stored = JSON.stringify((await advisor.readSession(ACME, patSession)).session);
  assert.doesNotMatch(stored, new RegExp(key));
  assert.doesNotMatch(stored, /Bayou#2026/);
  const full = await advisor.readSession(ACME, patSession);
  assert.equal(full.session.events.at(-1).type, "secret_blocked");
  assert.equal(full.session.events.at(-1).detail, "access_key, password");
});

test("a rating note is cleaned of passwords before it is saved", async () => {
  const r = await call(`${S}/{sessionId}/rate`, { params: one(patSession), body: { helped: true, note: "fine. my pwd: Saints!2026" } });
  assert.equal(r.body.rating.note, "fine. my pwd: [removed]");
});

test("the advisor is told NOIT sets up accounts and connections, and the warning follows the writing rules", async () => {
  assert.match(advisor.ADVISOR_GUIDANCE, /NOIT Group sets up business AI accounts and every connection to company systems/);
  assert.match(advisor.ADVISOR_GUIDANCE, /Do not give step by step instructions for creating a business AI account/);
  const warning = advisor.secretWarning(["password", "token"]);
  assert.doesNotMatch(warning, /\s[-\u2013\u2014]\s|\u2014|\u2013/);
  for (const sentence of warning.split(/(?<=[.!?])\s+/)) assert.doesNotMatch(sentence, /^(\*\*)?(And|But|Or|So|Yet|Nor|For)\b/);
});

test("people at NOIT's clients get what NOIT knows; anyone else gets the generic advisor", async () => {
  const before = profileReads.length;
  const started = await call(S, { caller: sam, body: {} });
  assert.equal(profileReads.length, before + 1);
  assert.deepEqual(profileReads.at(-1), { tenantId: ACME, userId: sam.userObjectId });
  assert.equal(started.body.known.jobTitle, "Service Advisor");
  assert.deepEqual(started.body.known.licenses, ["Microsoft 365 Business Premium"]);
  assert.equal(started.body.known.devices[0].release, "Windows 10");
  assert.deepEqual(started.body.known.businessApps, ["QuickBooks"]);

  const outsider = { tenantId: "44444444-4444-4444-8444-444444444444", isMspAdmin: false, canManageUsers: false, userObjectId: "dddddddd-0000-4000-8000-000000000004", userPrincipalName: "lee@elsewhere.test" };
  const generic = await call(S, { caller: outsider, body: {} });
  assert.equal(generic.status, 201);
  assert.equal(generic.body.known, null);
  assert.equal(profileReads.length, before + 1, "Graph is never read for a company NOIT does not manage");

  // Every company CIPP manages counts, even one missing from CLIENT_TENANTS.
  cippManaged.set(outsider.tenantId, { id: outsider.tenantId, name: "Elsewhere LLC", domain: "elsewhere.test" });
  const viaCipp = await call(S, { caller: outsider, body: {} });
  cippManaged.clear();
  assert.equal(viaCipp.body.known.jobTitle, "Service Advisor");
  assert.deepEqual(profileReads.at(-1), { tenantId: outsider.tenantId, userId: outsider.userObjectId });
});

test("profile parsing: email, who they write to, and file activity", () => {
  const rows = [
    { userPrincipalName: "Other@acme.test", sendCount: 1 },
    { userPrincipalName: "SAM@acme.test", sendCount: "312", receiveCount: 1450, readCount: 900 },
  ];
  const row = profile.reportRow(rows, "sam@acme.test");
  assert.deepEqual(profile.readEmailActivity(row), { sent: 312, received: 1450, read: 900 });
  assert.equal(profile.readEmailActivity(profile.reportRow(rows, "nobody@acme.test")), null);

  assert.deepEqual(
    profile.readFileActivity({ viewedOrEditedFileCount: 40, syncedFileCount: 3, sharedExternallyFileCount: 1 }, { viewedOrEditedFileCount: 12, syncedFileCount: 2 }),
    { sharePointFiles: 40, oneDriveFiles: 12, syncedFiles: 5, sharedExternally: 1 }
  );
  assert.equal(profile.readFileActivity(null, null), null);

  const trace = [
    { MessageId: "m1", RecipientAddress: "a@Acme.test", Subject: "Payroll for Q4" },
    { MessageId: "m1", RecipientAddress: "b@lender.example", Subject: "Payroll for Q4" },
    { MessageId: "m2", RecipientAddress: "c@lender.example", Subject: "Loan 4471" },
    { MessageId: "m3", RecipientAddress: "d@title.example", Subject: "Closing" },
  ];
  const who = profile.readCorrespondents(trace, ["acme.test"]);
  assert.deepEqual(who, { messages: 3, externalShare: 75, topDomains: [{ domain: "lender.example", messages: 2 }, { domain: "title.example", messages: 1 }] });
  assert.doesNotMatch(JSON.stringify(who), /Payroll|Loan|Closing|@/, "subjects and addresses are never kept");
  assert.equal(profile.readCorrespondents([], ["acme.test"]), null);

  const lines = profile.describeProfile({
    readAt: "", source: "cipp", jobTitle: null, department: null, licenses: [], microsoft365: true, desktopOffice: true, copilotLicense: false,
    devices: [], aiApps: [], businessApps: [], email: { sent: 312, received: 1450, read: 900 }, correspondents: who,
    files: { sharePointFiles: 40, oneDriveFiles: 12, syncedFiles: 5, sharedExternally: 1 }, gaps: [],
  });
  assert.match(lines, /312 sent/);
  assert.match(lines, /75% were outside the company/);
  assert.doesNotMatch(lines, /lender\.example/, "outside domains are not sent to the model");
});

test("profile parsing: licenses, devices and software", () => {
  assert.deepEqual(profile.readLicenses(["O365_BUSINESS_ESSENTIALS", "Microsoft_365_Copilot", "FLOW_FREE"]), {
    licenses: ["Microsoft 365 Business Basic", "Microsoft 365 Copilot"],
    microsoft365: true,
    desktopOffice: false,
    copilotLicense: true,
  });
  const win11 = profile.readDevice({ operatingSystem: "Windows", osVersion: "10.0.26100.2", physicalMemoryInBytes: 16 * 1024 ** 3, totalStorageSpaceInBytes: 512 * 1024 ** 3, freeStorageSpaceInBytes: 8 * 1024 ** 3, processorArchitecture: "arm64" });
  assert.deepEqual([win11.kind, win11.release, win11.memoryGb, win11.storageGb, win11.freeGb, win11.arch], ["computer", "Windows 11", 16, 512, 8, "ARM64"]);
  assert.equal(profile.readDevice({ operatingSystem: "iOS", osVersion: "18.2", model: "iPhone 15" }).kind, "phone");
  assert.equal(profile.readDevice({ operatingSystem: "iOS", osVersion: "18.2", model: "iPad Air" }).kind, "tablet");
  assert.equal(profile.readDevice({ operatingSystem: "macOS", osVersion: "15.1" }).release, "macOS 15");
  assert.equal(profile.readDevice({ operatingSystem: "Windows" }).memoryGb, null, "unknown memory stays unknown, not 0");
  assert.deepEqual(profile.readApps(["Claude", "Microsoft.Copilot", "Adobe Acrobat (64-bit)", "MSTeams", "Notepad++"]), {
    aiApps: ["Claude", "Microsoft Copilot"],
    businessApps: ["Adobe Acrobat", "Microsoft Teams"],
  });
});

// ─── Public advisor ──────────────────────────────────────────────

const PS = "public/advisor/sessions";
const visitor = (key, ip = "203.0.113.7") => ({ "x-advisor-key": key, "x-forwarded-for": `${ip}, 10.0.0.1` });

test("anyone can use the public advisor without signing in, and Graph is never read", async () => {
  const reads = profileReads.length;
  const started = await call(PS, { caller: null, headers: visitor(""), body: { answers: { scope: "company", microsoft: "google" }, website: "" } });
  assert.equal(started.status, 201);
  assert.match(started.body.key, /^[0-9a-f]{48}$/);
  assert.equal(started.body.known, null);
  assert.equal(profileReads.length, reads);
  const { id, key } = started.body;

  const stored = await advisor.readSession("public", id);
  assert.equal(stored.session.tenantId, "public");
  assert.doesNotMatch(JSON.stringify(stored.session), new RegExp(key), "only a hash of the key is kept");

  const r = await call(`${PS}/{sessionId}/ask`, { caller: null, params: one(id), headers: visitor(key), body: { message: "We are a 12 person dental office. Where do we start?" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.thread.length, 2);
  assert.match(asked.at(-1).system, /not a NOIT Group client yet/);

  const ev = await call(`${PS}/{sessionId}/events`, { caller: null, params: one(id), headers: visitor(key), body: { events: [{ type: "completed" }] } });
  assert.equal(ev.status, 200);
  const rated = await call(`${PS}/{sessionId}/rate`, { caller: null, params: one(id), headers: visitor(key), body: { helped: true } });
  assert.equal(rated.body.rating.helped, true);
});

test("a public session opens only with its own key", async () => {
  const a = (await call(PS, { caller: null, headers: visitor(""), body: {} })).body;
  const b = (await call(PS, { caller: null, headers: visitor(""), body: {} })).body;
  assert.equal((await call(`${PS}/{sessionId}`, { method: "GET", caller: null, params: one(a.id), headers: visitor(b.key) })).status, 404);
  assert.equal((await call(`${PS}/{sessionId}`, { method: "GET", caller: null, params: one(a.id), headers: visitor("") })).status, 404);
  assert.equal((await call(`${PS}/{sessionId}`, { method: "GET", caller: null, params: one(a.id), headers: visitor(a.key) })).status, 200);
  // A signed in session id is not reachable through the public routes either.
  assert.equal((await call(`${PS}/{sessionId}`, { method: "GET", caller: null, params: one(patSession), headers: visitor(a.key) })).status, 404);
});

test("a prospect's contact details are checked, saved, and shown to NOIT as a lead", async () => {
  const { id, key } = (await call(PS, { caller: null, headers: visitor(""), body: {} })).body;
  const c = (body) => call(`${PS}/{sessionId}/contact`, { caller: null, params: one(id), headers: visitor(key), body });
  const good = { name: "Dana Doe", company: "Bayou Dental", email: "Dana@BayouDental.example", phone: "(985) 555-0142", size: "11 to 50", message: "Call me. Our pwd: Crawfish#2026", consent: true, website: "" };
  assert.equal((await c({ ...good, consent: false })).status, 400);
  assert.equal((await c({ ...good, email: "not an email" })).status, 400);
  assert.equal((await c({ ...good, company: " " })).status, 400);
  const saved = await c(good);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.leadSaved, true);
  const stored = (await advisor.readSession("public", id)).session;
  assert.equal(stored.lead.email, "dana@bayoudental.example");
  assert.equal(stored.lead.message, "Call me. Our pwd: [removed]");
  assert.equal(stored.events.at(-1).type, "lead_saved");

  const review = await call("kreweaim/advisor/review", { method: "GET", caller: staff });
  const row = review.body.sessions.find((x) => x.id === id);
  assert.equal(row.tenantId, "public");
  assert.deepEqual(row.lead, { name: "Dana Doe", company: "Bayou Dental", email: "dana@bayoudental.example" });
  assert.equal(review.body.tenants.public, "Public advisor");
  const one_ = await call("kreweaim/advisor/review/{sessionTenant}/{sessionId}", { method: "GET", caller: staff, params: { sessionTenant: "public", sessionId: id } });
  assert.equal(one_.body.session.lead.company, "Bayou Dental");
});

test("bots that fill the hidden field get nothing saved", async () => {
  const before = (await call("kreweaim/advisor/review", { method: "GET", caller: staff })).body.sessions.length;
  const r = await call(PS, { caller: null, headers: visitor(""), body: { website: "http://spam.example" } });
  assert.equal(r.status, 204);
  const after = (await call("kreweaim/advisor/review", { method: "GET", caller: staff })).body.sessions.length;
  assert.equal(after, before);
});

test("there is no question limit, only a guard against scripts", async () => {
  const pub = require("../dist/src/lib/publicAdvisor.js");
  const ip = "198.51.100.9";
  for (let i = 0; i < pub.PUBLIC_LIMITS.start; i++) assert.equal((await call(PS, { caller: null, headers: visitor("", ip), body: {} })).status, 201);
  const over = await call(PS, { caller: null, headers: visitor("", ip), body: {} });
  assert.equal(over.status, 429);
  assert.match(over.body.message, /few minutes/);
  assert.equal((await call(PS, { caller: null, headers: visitor("", "198.51.100.10"), body: {} })).status, 201, "another visitor is not affected");

  // A long conversation keeps going: no per session question limit.
  const pubIp = "198.51.100.20";
  const { id, key } = (await call(PS, { caller: null, headers: visitor("", pubIp), body: {} })).body;
  const stored = await advisor.readSession("public", id);
  await advisor.updateOwnSession(pub.publicOwner(key), id, (x) => {
    for (let i = 0; i < 40; i++) x.thread.push({ from: "you", text: "q", at: stored.session.startedAt }, { from: "advisor", text: "a", at: stored.session.startedAt });
  });
  const r = await call(`${PS}/{sessionId}/ask`, { caller: null, params: one(id), headers: visitor(key, pubIp), body: { message: "one more?" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.thread.length, 82);

  const member = await call(S, { caller: sam, body: {} });
  await advisor.updateOwnSession({ tenantId: ACME, userId: sam.userObjectId, upn: sam.userPrincipalName }, member.body.id, (x) => {
    for (let i = 0; i < 40; i++) x.thread.push({ from: "you", text: "q", at: x.startedAt }, { from: "advisor", text: "a", at: x.startedAt });
  });
  assert.equal((await call(`${S}/{sessionId}/ask`, { caller: sam, params: one(member.body.id), body: { message: "and another?" } })).status, 200);

  process.env.KREWEAIM_PUBLIC_ADVISOR = "off";
  assert.equal((await call(PS, { caller: null, headers: visitor("", "198.51.100.12"), body: {} })).status, 503);
  delete process.env.KREWEAIM_PUBLIC_ADVISOR;
});

test("a signed in person can email the conversation, only ever to their own address", async () => {
  delete process.env.KREWEAIM_ADVISOR_MAIL_FROM;
  const before = (await call(`${S}/{sessionId}`, { method: "GET", params: one(patSession) })).body;
  assert.equal(before.canEmail, false, "the button stays hidden until mail is set up");

  process.env.KREWEAIM_ADVISOR_MAIL_FROM = "advisor@noit.test";
  const r = await call(`${S}/{sessionId}/email`, { params: one(patSession), body: { email: "someone@else.test" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.canEmail, true);
  assert.equal(r.body.emailedTo, "pat@acme.test");
  const mailed = sent.at(-1);
  assert.equal(mailed.to, "pat@acme.test");
  assert.equal(mailed.publicPage, false);
  assert.equal(mailed.subject, "Your KreweAIM Advisor questions and answers");
  assert.match(mailed.body, /You asked: Should I just buy ChatGPT Plus for myself\?/);
  assert.match(mailed.body, /Start with Copilot Chat, it is already yours\./);
  assert.doesNotMatch(mailed.body, /\s[—–-]\s/, "no dashes as punctuation");
  const withPath = mail.transcriptText({ thread: [], result: { path: [{ label: "Start here", options: ["copilot_chat"] }, { label: "Then", options: ["chatgpt", "claude"] }] } }, false);
  assert.match(withPath.body, /Your AI path\n  Start here: Microsoft 365 Copilot Chat\n  Then: ChatGPT or Claude/);
  assert.match(withPath.body, /You have not typed any questions yet/);

  const stored = (await advisor.readSession(ACME, patSession)).session;
  assert.equal(stored.emails.at(-1).to, "pat@acme.test");
  assert.equal(stored.events.at(-1).type, "emailed");
  const review = await call("kreweaim/advisor/review", { method: "GET", caller: staff });
  assert.equal(review.body.sessions.find((x) => x.id === patSession).emailed, true);

  // Someone else cannot email another person's session.
  assert.equal((await call(`${S}/{sessionId}/email`, { caller: sam, params: one(patSession), body: {} })).status, 404);
});

test("a public visitor can email the conversation to an address they type", async () => {
  process.env.KREWEAIM_ADVISOR_MAIL_FROM = "advisor@noit.test";
  const ip = "198.51.100.30";
  const { id, key } = (await call(PS, { caller: null, headers: visitor("", ip), body: {} })).body;
  const e = (body, from = ip) => call(`${PS}/{sessionId}/email`, { caller: null, params: one(id), headers: visitor(key, from), body });
  assert.equal((await e({ email: "not an email", website: "" })).status, 400);

  const count = sent.length;
  const bot = await e({ email: "victim@spam.example", website: "http://spam.example" });
  assert.equal(bot.status, 200);
  assert.equal(sent.length, count, "nothing is sent for a bot");

  const ok = await e({ email: "Dana@BayouDental.example", website: "" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.emailedTo, "dana@bayoudental.example");
  assert.equal(sent.at(-1).publicPage, true);
  assert.match(sent.at(-1).body, /Reply to this email to start a conversation/);

  const pub = require("../dist/src/lib/publicAdvisor.js");
  for (let i = 1; i < pub.PUBLIC_LIMITS.email; i++) assert.equal((await e({ email: "dana@bayoudental.example", website: "" })).status, 200);
  assert.equal((await e({ email: "dana@bayoudental.example", website: "" })).status, 429, "a few emails an hour, so the page cannot be used to send spam");

  // Not set up: a clear error, nothing recorded.
  mail.sendTranscript = realSendTranscript;
  delete process.env.KREWEAIM_ADVISOR_MAIL_FROM;
  const off = await call(`${PS}/{sessionId}/email`, { caller: null, params: one(id), headers: visitor(key, "198.51.100.31"), body: { email: "dana@bayoudental.example", website: "" } });
  assert.equal(off.status, 503);
});
