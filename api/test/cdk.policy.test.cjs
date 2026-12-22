const test = require("node:test");
const assert = require("node:assert/strict");
const {
  deriveDmsUserId,
  resolveCDK,
  temporaryPassword,
} = require("../dist/src/lib/cdkMatrix.js");

test("stable matrix rows authorize deterministic CDK provisioning", () => {
  const result = resolveCDK("Geaux Chevrolet - West", "Service", "Service Advisor");
  assert.equal(result.state, "ok");
  assert.equal(result.cdkRequired, true);
  assert.equal(result.reviewRequired, false);
  assert.equal(result.store.storeId, "S100187469");
  assert.equal(result.profile, "SADV");
  assert.deepEqual(result.accounts, ["GCW-S"]);
});

test("working matrix rows pause for NOIT review", () => {
  const result = resolveCDK("Geaux Chevrolet - West", "Accounting", "Controller");
  assert.equal(result.cdkRequired, true);
  assert.equal(result.reviewRequired, true);
});

test("no access titles never queue CDK", () => {
  const result = resolveCDK("Geaux Chevrolet - West", "Sales", "Sales Advisor");
  assert.equal(result.state, "no-access");
  assert.equal(result.cdkRequired, false);
});

test("DMS user ids are derived without manager input", () => {
  assert.equal(deriveDmsUserId("Charles", "Landry"), "landryc");
  assert.equal(deriveDmsUserId("Jean", "D'Arcy-Smith"), "darcysmithj");
  assert.equal(deriveDmsUserId("Christopher", "Spicer"), "spicerc");
});

test("CDK temporary passwords use the protected deployment setting", () => {
  const configured = "Configured9!";
  assert.equal(temporaryPassword({ CDK_INITIAL_PASSWORD: configured }), configured);
  assert.throws(() => temporaryPassword({}), /CDK_INITIAL_PASSWORD/);
});

test("accounting uses the shared ledger and only accounts the store has", () => {
  const clerk = resolveCDK("Geaux SuperCenter - Baton Rouge", "Administration", "Accounting - Clerk");
  assert.deepEqual(clerk.accounts, ["AC", "GC-A", "GSC-FI", "GSC-SL", "GSC-V"]);
  const billing = resolveCDK("Geaux Ford - Denham Springs", "Administration", "Accounting - Billing");
  assert.deepEqual(billing.accounts, ["AC", "GC-A"]);
  const advisor = resolveCDK("Geaux SuperCenter - Baton Rouge", "Service", "Service Advisor");
  assert.equal(advisor.state, "manual");
});
