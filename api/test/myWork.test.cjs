const test = require("node:test");
const assert = require("node:assert/strict");
const { config } = require("../dist/src/lib/config.js");
const { relaySelf } = require("../dist/src/lib/kreweworksSelf.js");

const CLIENT = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "aaaaaaaa-0000-4000-8000-000000000002";
const me = (over) => ({ tenantId: CLIENT, isMspAdmin: false, canManageUsers: false, userObjectId: "oid", userPrincipalName: "Dana@Client.example", ...over });

function setup() {
  process.env.KREWEWORKS_PORTALS = JSON.stringify({ [CLIENT]: "https://portal.example.test" });
  process.env.KREWEWORKS_SERVICE_KEY = "k".repeat(32);
}
function fakeFetch(reply) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const r = typeof reply === "function" ? reply(url, init) : reply;
    return new Response(r.body ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: r.headers ?? { "content-type": "application/json" } });
  };
  fn.calls = calls;
  return fn;
}

test("my work: sends only the verified identity to the caller's own portal", async () => {
  setup();
  const f = fakeFetch({ json: { person: { id: "P-1" }, assignments: [] } });
  const r = await relaySelf(me(), { method: "GET", path: "my", search: "" }, f);
  assert.equal(r.status, 200);
  assert.equal(r.jsonBody.available, true);
  assert.equal(f.calls[0].url, "https://portal.example.test/api/service/self/my");
  const h = f.calls[0].init.headers;
  assert.equal(h["X-KreweWorks-Self-Upn"], "dana@client.example");
  assert.equal(h["X-KreweWorks-Self-Tid"], CLIENT);
  assert.equal(h["X-KreweWorks-Service-Key"], "k".repeat(32));
  assert.equal(f.calls[0].init.redirect, "manual");
});

test("my work: no portal, unknown person, and app-only tokens", async () => {
  setup();
  const f = fakeFetch({ status: 404, json: { error: "We could not find a current employee record for your account." } });
  let r = await relaySelf(me({ tenantId: OTHER }), { method: "GET", path: "my", search: "" }, f);
  assert.deepEqual(r.jsonBody, { available: false, reason: "no_portal" });
  assert.equal(f.calls.length, 0, "nothing is sent when the tenant has no portal");
  r = await relaySelf(me(), { method: "GET", path: "my", search: "" }, f);
  assert.equal(r.jsonBody.available, false); assert.equal(r.jsonBody.reason, "no_record");
  await assert.rejects(relaySelf(me({ userPrincipalName: "" }), { method: "GET", path: "my", search: "" }, f), /own work account/);
  // MSP staff have no reach into a client's portal through My Work.
  r = await relaySelf(me({ tenantId: "7fb15bf6-9cea-4c72-89bd-1ab9f16eec8e", isMspAdmin: true }), { method: "GET", path: "my", search: "" }, f);
  assert.equal(r.jsonBody.reason, "no_portal");
});

test("my work: only employee paths are forwarded", async () => {
  setup();
  const f = fakeFetch({ json: {} });
  for (const p of ["requests", "people/P-1", "access", "applicants", "screening", "service/self/my", "performance/metrics", "training/assign", "../requests", "my/../requests", "evaluations/cycles", "evaluations/cycles/EC-1/rollup/P-1", "evaluations/item/EV-1/actions/reopen", "evaluations/forms"]) {
    await assert.rejects(relaySelf(me(), { method: "GET", path: p, search: "" }, f), /Not found/, p);
  }
  assert.equal(f.calls.length, 0);
  for (const p of ["calendar", "performance/reviews/R-1", "performance/reviews/R-1/actions/acknowledge", "training/assignments/A-1/complete", "training/sessions/S-1/ics", "evaluations/mine", "evaluations/item/EV-1", "evaluations/item/EV-1/answers"]) {
    await relaySelf(me(), { method: "GET", path: p, search: "" }, f);
  }
  assert.equal(f.calls.length, 8);
});

test("my work: errors carry the portal's message; files come back as downloads", async () => {
  setup();
  let f = fakeFetch({ status: 403, json: { error: "Your role does not allow this action." } });
  let r = await relaySelf(me(), { method: "POST", path: "performance/reviews/R-1/actions/share", search: "", body: "{}" }, f);
  assert.equal(r.status, 403); assert.equal(r.jsonBody.message, "Your role does not allow this action.");
  f = fakeFetch({ status: 302, json: {} });
  await assert.rejects(relaySelf(me(), { method: "GET", path: "my", search: "" }, f), /not set up/);
  f = fakeFetch({ body: "BEGIN:VCALENDAR", headers: { "content-type": "text/calendar", "content-disposition": 'attachment; filename="ethics<script>.ics"' } });
  r = await relaySelf(me(), { method: "GET", path: "training/sessions/S-1/ics", search: "" }, f);
  assert.equal(r.body.toString(), "BEGIN:VCALENDAR");
  assert.match(r.headers["Content-Disposition"], /^attachment; filename="ethics_script_.ics"$/);
  delete process.env.KREWEWORKS_SERVICE_KEY;
  await assert.rejects(relaySelf(me(), { method: "GET", path: "my", search: "" }, f), /not connected/);
  delete process.env.KREWEWORKS_PORTALS;
});
