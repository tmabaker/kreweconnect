const test = require("node:test");
const assert = require("node:assert/strict");

const bm = require("../dist/src/lib/benchmark.js");

const TENANT = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";

/** In-memory stand-in for the private blob container, with etag checks. */
function memoryStore() {
  const files = new Map();
  let n = 0;
  return {
    files,
    async read(path) {
      return files.get(path) ?? null;
    },
    async write(path, text, etag) {
      const cur = files.get(path);
      if (etag === null && cur) throw new (require("../dist/src/lib/http.js").ConflictError)("exists");
      if (etag && (!cur || cur.etag !== etag)) throw new (require("../dist/src/lib/http.js").ConflictError)("changed");
      files.set(path, { text, etag: `e${++n}` });
    },
    async remove(path) {
      return files.delete(path);
    },
  };
}

function sample(overrides = {}) {
  return {
    version: 1,
    client: "Example Co",
    tenantId: TENANT,
    measuredOn: "2026-11-19",
    currency: "USD",
    assumptions: { supportRate: 125, hardwareLifeMonths: 36, hardwareSalesTax: 0, includeSupport: true, includePlatforms: true },
    totals: { people: 3, monthly: 360, annual: 4320, perPersonMonthly: 120, platformsPerPersonMonthly: 5 },
    costMix: [{ name: "Microsoft", monthly: 66 }],
    roles: [
      {
        role: "Ops | Clerk", department: "Ops", title: "Clerk", people: 3, softwareMonthly: 22, supportHoursPerYear: 8.8,
        supportMonthly: 91.67, kit: "Standard laptop kit", kitUpfront: 2500, kitPriceComplete: true,
        trueCostMonthly: 113.67, fullyLoadedMonthly: 118.67,
        products: [{ name: "Microsoft 365 Business Premium", category: "Microsoft", qty: 1, monthly: 22 }],
      },
    ],
    departments: [{ name: "Ops", people: 3, monthly: 356, perPersonMonthly: 118.67, supportHours: 26.4 }],
    locations: [],
    platforms: [{ name: "Backup", annual: 180, perPersonMonthly: 5, pending: false }],
    kits: [{ name: "Standard laptop kit", upfront: 2500, complete: true }],
    ...overrides,
  };
}

const client = (upn, tid = TENANT) => ({ tenantId: tid, isMspAdmin: false, canManageUsers: false, userObjectId: "u1", userPrincipalName: upn });

test("a benchmark filed under another tenant is refused", () => {
  assert.throws(() => bm.validateBenchmark(sample(), OTHER), /different client tenant/);
});

test("unknown fields never reach what clients see", () => {
  const input = sample({ people: [{ name: "Jane Doe", upn: "jane@example.com" }] });
  input.roles[0].margin = 12.5;
  input.roles[0].members = ["jane@example.com"];
  const b = bm.validateBenchmark(input, TENANT);
  assert.equal("people" in b, false);
  assert.equal("margin" in b.roles[0], false);
  assert.equal("members" in b.roles[0], false);
  assert.equal(JSON.stringify(b).includes("jane"), false);
});

test("bad numbers and empty role lists are refused", () => {
  const neg = sample();
  neg.roles[0].softwareMonthly = -1;
  assert.throws(() => bm.validateBenchmark(neg, TENANT), /zero or more/);
  assert.throws(() => bm.validateBenchmark(sample({ roles: [] }), TENANT), /no roles/);
  assert.throws(() => bm.validateBenchmark(sample({ version: 2 }), TENANT), /Unsupported/);
  assert.throws(() => bm.validateBenchmark(sample({ measuredOn: "yesterday" }), TENANT), /date/);
});

test("publishing stamps who and when, and reads back", async () => {
  bm.setBenchmarkStorage(memoryStore());
  const b = await bm.writeBenchmark(TENANT, sample(), "tech@noit.example");
  assert.equal(b.publishedBy, "tech@noit.example");
  assert.ok(b.publishedAt);
  assert.equal((await bm.readBenchmark(TENANT)).totals.perPersonMonthly, 120);
  assert.equal(await bm.readBenchmark(OTHER), null);
  bm.setBenchmarkStorage(null);
});

test("invites match the caller's sign-in name, case-insensitive, and only in their own tenant", async () => {
  bm.setBenchmarkStorage(memoryStore());
  await bm.addInvite(TENANT, "  CFO@Example.com ", "The CFO", "tech@noit.example");
  const { list } = await bm.readInvites(TENANT);
  assert.equal(list.invites.length, 1);
  assert.equal(list.invites[0].email, "cfo@example.com");
  assert.ok(bm.inviteFor(client("cfo@EXAMPLE.com"), list));
  assert.equal(bm.inviteFor(client("clerk@example.com"), list), null);
  assert.equal(bm.inviteFor(client(""), list), null);
  // The invite list is read per tenant, so another tenant's list never admits this person.
  assert.equal((await bm.readInvites(OTHER)).list.invites.length, 0);
  bm.setBenchmarkStorage(null);
});

test("inviting twice keeps one invite; revoking removes it", async () => {
  bm.setBenchmarkStorage(memoryStore());
  const a = await bm.addInvite(TENANT, "cfo@example.com", null, "tech");
  const b = await bm.addInvite(TENANT, "cfo@example.com", null, "tech");
  assert.equal(a.id, b.id);
  await bm.removeInvite(TENANT, a.id);
  assert.equal((await bm.readInvites(TENANT)).list.invites.length, 0);
  await assert.rejects(bm.removeInvite(TENANT, a.id), /no longer exists/);
  bm.setBenchmarkStorage(null);
});

test("invite addresses are validated", async () => {
  bm.setBenchmarkStorage(memoryStore());
  await assert.rejects(bm.addInvite(TENANT, "not an email", null, "tech"), /sign-in address/);
  await assert.rejects(bm.addInvite("not-a-guid", "a@b.co", null, "tech"), /Unknown tenant/);
  bm.setBenchmarkStorage(null);
});

test("first open is recorded once", async () => {
  bm.setBenchmarkStorage(memoryStore());
  const inv = await bm.addInvite(TENANT, "cfo@example.com", null, "tech");
  await bm.markOpened(TENANT, inv.id);
  const first = (await bm.readInvites(TENANT)).list.invites[0].firstOpenedAt;
  assert.ok(first);
  await bm.markOpened(TENANT, inv.id);
  assert.equal((await bm.readInvites(TENANT)).list.invites[0].firstOpenedAt, first);
  bm.setBenchmarkStorage(null);
});

test("info notes keep only known fields and link only to KreweReview ids", () => {
  const CONTRACT = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
  const input = sample({
    platforms: [
      {
        name: "Research subscription",
        annual: 1200,
        perPersonMonthly: 33.33,
        pending: false,
        info: { basis: "contract", detail: "Flat monthly charge.", source: "Order form", contractId: CONTRACT.toUpperCase(), asOf: "2026-12-08", secret: "x" },
      },
    ],
    costMix: [{ name: "Microsoft", monthly: 66, info: { basis: "measured", detail: "From license counts." } }],
  });
  const out = bm.validateBenchmark(input, TENANT);
  assert.deepEqual(out.platforms[0].info, {
    basis: "contract",
    detail: "Flat monthly charge.",
    source: "Order form",
    contractId: CONTRACT,
    asOf: "2026-12-08",
  });
  assert.equal(out.costMix[0].info.contractId, null);
  assert.equal("info" in out.roles[0].products[0], false, "no info stays no info");
});

test("bad info notes are refused", () => {
  const withInfo = (info) => sample({ costMix: [{ name: "Microsoft", monthly: 66, info }] });
  assert.throws(() => bm.validateBenchmark(withInfo({ basis: "rumor", detail: "x" }), TENANT), /basis/);
  assert.throws(() => bm.validateBenchmark(withInfo({ basis: "estimate" }), TENANT), /detail/);
  assert.throws(() => bm.validateBenchmark(withInfo({ basis: "contract", detail: "x", contractId: "../../etc" }), TENANT), /KreweReview/);
  assert.throws(() => bm.validateBenchmark(withInfo({ basis: "contract", detail: "x", asOf: "Dec 8" }), TENANT), /date/);
  assert.throws(() => bm.validateBenchmark(withInfo({ basis: "estimate", detail: "x".repeat(1201) }), TENANT), /too long/);
});

test("per-seat costs keep only known fields and are validated", () => {
  const out = bm.validateBenchmark(
    sample({ seatCosts: [{ name: "Per-user fee", monthly: 179, departments: ["Attorneys"], extra: 1, info: { basis: "contract", detail: "Per user." } }] }),
    TENANT
  );
  assert.deepEqual(Object.keys(out.seatCosts[0]).sort(), ["departments", "info", "monthly", "name", "roles"]);
  assert.deepEqual(out.seatCosts[0].departments, ["Attorneys"]);
  assert.deepEqual(bm.validateBenchmark(sample(), TENANT).seatCosts, []);
  assert.throws(() => bm.validateBenchmark(sample({ seatCosts: [{ name: "x", monthly: "lots", departments: [] }] }), TENANT), /monthly/);
  assert.throws(() => bm.validateBenchmark(sample({ seatCosts: [{ name: "x", monthly: 1, departments: [5] }] }), TENANT), /departments/);
});

test("per-seat costs can be limited to role names", () => {
  const out = bm.validateBenchmark(sample({ seatCosts: [{ name: "Timekeeper seat", monthly: 50, roles: ["Attorneys | Associate"] }] }), TENANT);
  assert.deepEqual(out.seatCosts[0].roles, ["Attorneys | Associate"]);
  assert.deepEqual(out.seatCosts[0].departments, []);
  assert.throws(() => bm.validateBenchmark(sample({ seatCosts: [{ name: "x", monthly: 1, roles: [7] }] }), TENANT), /roles/);
});
