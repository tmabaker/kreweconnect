const test = require("node:test");
const assert = require("node:assert/strict");

const ma = require("../dist/src/lib/moduleAccess.js");
const { ConflictError } = require("../dist/src/lib/http.js");

const TENANT = "11111111-2222-3333-4444-555555555555";

function memoryStore() {
  const files = new Map();
  let n = 0;
  return {
    files,
    async read(path) { return files.get(path) ?? null; },
    async write(path, text, etag) {
      const cur = files.get(path);
      if (etag === null && cur) throw new ConflictError("exists");
      if (etag && (!cur || cur.etag !== etag)) throw new ConflictError("changed");
      files.set(path, { text, etag: `e${++n}` });
    },
  };
}

const client = (upn) => ({ tenantId: TENANT, isMspAdmin: false, canManageUsers: false, userObjectId: "o-" + upn, userPrincipalName: upn });
const staff = { tenantId: "7fb15bf6-9cea-4c72-89bd-1ab9f16eec8e", isMspAdmin: true, canManageUsers: true, userObjectId: "s1", userPrincipalName: "tech@noit.test" };

test.beforeEach(() => {
  ma.setRequestStorage(memoryStore());
  ma.setRequestNotifier(null);
  delete process.env.MODULE_REQUEST_NOTIFY;
  delete process.env.KREWEREVIEW_CLIENT_ACCESS;
});

test("a client files a request; a repeat while pending returns the same one", async () => {
  const first = await ma.addRequest(client("Kim@FH.test"), "krewereview", " Need contract renewals ", "Kim");
  assert.equal(first.created, true);
  assert.equal(first.request.status, "pending");
  assert.equal(first.request.requestedBy, "kim@fh.test");
  assert.equal(first.request.note, "Need contract renewals");
  assert.equal(first.request.notified, false); // no mail settings
  const again = await ma.addRequest(client("kim@fh.test"), "krewereview", "", null);
  assert.equal(again.created, false);
  assert.equal(again.request.id, first.request.id);
  assert.equal((await ma.listRequests(TENANT)).length, 1);
});

test("unknown modules and NOIT staff are refused", async () => {
  await assert.rejects(ma.addRequest(client("a@fh.test"), "kreweeverything", "", null), /Unknown module/);
  await assert.rejects(ma.addRequest(staff, "krewereview", "", null), /NOIT staff/);
});

test("NOIT resolves a request, and the client can then ask again", async () => {
  const { request } = await ma.addRequest(client("a@fh.test"), "krewegovernance", "", null);
  const done = await ma.resolveRequest(TENANT, request.id, "provisioned", "tech@noit.test");
  assert.equal(done.status, "provisioned");
  assert.equal(done.resolvedBy, "tech@noit.test");
  await assert.rejects(ma.resolveRequest(TENANT, request.id, "maybe", "x"), /Status must be/);
  const fresh = await ma.addRequest(client("a@fh.test"), "krewegovernance", "", null);
  assert.equal(fresh.created, true);
  const mine = await ma.myRequests(client("a@fh.test"));
  assert.equal(mine.length, 2);
  assert.equal((await ma.myRequests(client("b@fh.test"))).length, 0);
});

test("a successful notification is recorded; a failing one does not lose the request", async () => {
  ma.setRequestNotifier(async () => true);
  const ok = await ma.addRequest(client("a@fh.test"), "krewebenchmark", "", null);
  assert.equal(ok.request.notified, true);
  assert.equal((await ma.listRequests(TENANT))[0].notified, true);
  ma.setRequestNotifier(async () => { throw new Error("mail down"); });
  const kept = await ma.addRequest(client("b@fh.test"), "krewebenchmark", "", null);
  assert.equal(kept.created, true);
  assert.equal(kept.request.notified, false);
  assert.equal((await ma.listRequests(TENANT)).length, 2);
});

test("KreweReview admission: staff always, clients only when named", () => {
  assert.equal(ma.isReviewAdmitted(staff, TENANT), true);
  assert.equal(ma.isReviewAdmitted(client("a@fh.test"), TENANT), false);
  process.env.KREWEREVIEW_CLIENT_ACCESS = JSON.stringify({ [TENANT.toUpperCase()]: ["A@fh.test"] });
  assert.equal(ma.isReviewAdmitted(client("a@fh.test"), TENANT), true);
  assert.equal(ma.isReviewAdmitted(client("b@fh.test"), TENANT), false);
  process.env.KREWEREVIEW_CLIENT_ACCESS = "{not json";
  assert.equal(ma.isReviewAdmitted(client("a@fh.test"), TENANT), false);
});
