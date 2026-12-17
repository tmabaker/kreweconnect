/**
 * KreweBenchmark data shapes and the calculator. Pure: no network, no sign-in,
 * so it can be tested on its own. The API client is benchmarkService.ts.
 */

/** Where a number came from. Shown behind an info button; contractId opens it in KreweReview. */
export type InfoBasis = "contract" | "invoice" | "quote" | "estimate" | "measured" | "budget" | "list price";

export interface BenchmarkInfo {
  basis: InfoBasis;
  detail: string;
  source: string | null;
  contractId: string | null;
  asOf: string | null;
}

export interface BenchmarkProduct {
  name: string;
  category: string;
  qty: number;
  monthly: number;
  info?: BenchmarkInfo;
}

export interface BenchmarkRole {
  role: string;
  department: string;
  title: string;
  people: number;
  softwareMonthly: number;
  supportHoursPerYear: number;
  supportMonthly: number;
  kit: string | null;
  kitUpfront: number;
  kitPriceComplete: boolean;
  trueCostMonthly: number;
  fullyLoadedMonthly: number;
  products: BenchmarkProduct[];
}

export interface BenchmarkGroup {
  name: string;
  people: number;
  monthly: number;
  perPersonMonthly: number;
  supportHours: number;
}

export interface BenchmarkSeatCost {
  name: string;
  monthly: number;
  /** Applies to these departments or these role names; both empty = everyone. */
  departments: string[];
  roles?: string[];
  info?: BenchmarkInfo;
}

export interface Benchmark {
  version: 1;
  client: string;
  tenantId: string;
  measuredOn: string;
  currency: "USD";
  assumptions: {
    supportRate: number;
    hardwareLifeMonths: number;
    hardwareSalesTax: number;
    includeSupport: boolean;
    includePlatforms: boolean;
    /** NOIT's default for this client: whether equipment is counted. The page switch starts here. */
    includeHardware?: boolean;
  };
  totals: { people: number; monthly: number; annual: number; perPersonMonthly: number; platformsPerPersonMonthly: number };
  costMix: Array<{ name: string; monthly: number; info?: BenchmarkInfo }>;
  roles: BenchmarkRole[];
  departments: BenchmarkGroup[];
  locations: BenchmarkGroup[];
  platforms: Array<{ name: string; annual: number | null; perPersonMonthly: number; pending: boolean; info?: BenchmarkInfo }>;
  /** Platform costs that grow with each added person; empty departments = everyone. */
  seatCosts?: BenchmarkSeatCost[];
  kits: Array<{ name: string; upfront: number; complete: boolean }>;
  publishedAt?: string;
  publishedBy?: string;
}

export interface BenchmarkInvite {
  id: string;
  email: string;
  name: string | null;
  invitedAt: string;
  invitedBy: string;
  firstOpenedAt: string | null;
}

// ─── Calculator ─────────────────────────────────────────────────────

/**
 * How company platforms count for added people:
 *  seat    only the per-seat costs that grow with each person (the true added cost)
 *  average the firm-wide average share, fixed costs included
 *  none    left out
 */
export type PlatformMode = "seat" | "average" | "none";

export interface CalcOptions {
  headcount: number;
  includeHardware: boolean;
  /** Older callers: true = "average", false = "none". Ignored when platformMode is set. */
  includePlatforms?: boolean;
  platformMode?: PlatformMode;
}

/** The per-seat platform costs that apply to a role: listed by department or role name; both empty = everyone. */
export function seatCostsFor(b: Benchmark, role: BenchmarkRole): BenchmarkSeatCost[] {
  return (b.seatCosts ?? []).filter((c) => {
    const roles = c.roles ?? [];
    if (c.departments.length === 0 && roles.length === 0) return true;
    return c.departments.includes(role.department) || roles.includes(role.role);
  });
}

export interface PlanRow {
  role: string;
  headcount: number;
}

export interface PlanResult {
  rows: Array<{ role: BenchmarkRole; headcount: number; result: CalcResult }>;
  people: number;
  monthly: number;
  firstYear: number;
  hardwareUpfront: number;
}

/** A hiring plan across several titles: each row priced by calculate(), then summed. Unknown roles are skipped. */
export function calculatePlan(b: Benchmark, plan: PlanRow[], o: Omit<CalcOptions, "headcount">): PlanResult {
  const rows = plan.flatMap((p) => {
    const role = b.roles.find((r) => r.role === p.role);
    if (!role) return [];
    const result = calculate(b, role, { ...o, headcount: p.headcount });
    return [{ role, headcount: Math.max(0, Math.floor(p.headcount || 0)), result }];
  });
  return {
    rows,
    people: rows.reduce((a, r) => a + r.headcount, 0),
    monthly: rows.reduce((a, r) => a + r.result.monthly, 0),
    firstYear: rows.reduce((a, r) => a + r.result.firstYear, 0),
    hardwareUpfront: rows.reduce((a, r) => a + r.result.hardwareUpfront, 0),
  };
}

/** The default for a client: per-seat when NOIT published per-seat costs, else the average share. */
export function defaultPlatformMode(b: Benchmark): PlatformMode {
  if (!b.assumptions.includePlatforms) return "none";
  return (b.seatCosts ?? []).length > 0 ? "seat" : "average";
}

export interface CalcResult {
  perPersonMonthly: number;
  monthly: number;
  firstYear: number;
  hardwareUpfront: number;
  lines: Array<{ label: string; perPersonMonthly: number }>;
}

/** What `headcount` more people in this role cost. Same arithmetic as the TrueCost workbook's Calculator tab. */
export function calculate(b: Benchmark, role: BenchmarkRole, o: CalcOptions): CalcResult {
  const n = Math.max(0, Math.floor(o.headcount || 0));
  const life = b.assumptions.hardwareLifeMonths || 36;
  const mode: PlatformMode = o.platformMode ?? (o.includePlatforms ? "average" : "none");
  const platforms =
    mode === "average"
      ? b.totals.platformsPerPersonMonthly
      : mode === "seat"
        ? seatCostsFor(b, role).reduce((a, c) => a + c.monthly, 0)
        : 0;
  const hwUpfront = o.includeHardware ? role.kitUpfront : 0;
  const hwMonthly = hwUpfront / life;
  const lines = [
    { label: "Software and services", perPersonMonthly: role.softwareMonthly },
    { label: "Support", perPersonMonthly: role.supportMonthly },
  ];
  if (mode === "average") lines.push({ label: "Company platforms (average share)", perPersonMonthly: platforms });
  if (mode === "seat") lines.push({ label: "Per-seat platform costs", perPersonMonthly: platforms });
  if (o.includeHardware) lines.push({ label: `Hardware over ${life} months`, perPersonMonthly: hwMonthly });
  const perPersonMonthly = role.softwareMonthly + role.supportMonthly + platforms + hwMonthly;
  return {
    perPersonMonthly,
    monthly: perPersonMonthly * n,
    firstYear: ((role.softwareMonthly + role.supportMonthly + platforms) * 12 + hwUpfront) * n,
    hardwareUpfront: hwUpfront * n,
    lines,
  };
}

// ─── Equipment on or off, page wide ────────────────────────────────

/** Equipment cost per person per month for a role, spread over the kit's life. */
export function hardwareMonthly(b: Benchmark, role: BenchmarkRole): number {
  return role.kitUpfront / (b.assumptions.hardwareLifeMonths || 36);
}

/**
 * The benchmark with equipment counted in (on) or left out (off). Published
 * figures never include equipment, so "off" returns them unchanged and "on"
 * adds each role's kit over its life to the role, department and company
 * totals and to the cost mix. Locations are published as measured and have no
 * role mapping, so they stay as they are; `locationsIncludeHardware` says so.
 */
export function withHardware(b: Benchmark, on: boolean): Benchmark & { locationsIncludeHardware: boolean } {
  if (!on) return { ...b, locationsIncludeHardware: false };
  const roles = b.roles.map((r) => {
    const hw = hardwareMonthly(b, r);
    return { ...r, trueCostMonthly: r.trueCostMonthly + hw, fullyLoadedMonthly: r.fullyLoadedMonthly + hw };
  });
  const hwByDept = new Map<string, number>();
  let hwTotal = 0;
  for (const r of b.roles) {
    const add = hardwareMonthly(b, r) * r.people;
    hwTotal += add;
    const key = r.department || "Unassigned";
    hwByDept.set(key, (hwByDept.get(key) ?? 0) + add);
  }
  const departments = b.departments.map((g) => {
    const monthly = g.monthly + (hwByDept.get(g.name) ?? 0);
    return { ...g, monthly, perPersonMonthly: g.people ? monthly / g.people : 0 };
  });
  const monthly = b.totals.monthly + hwTotal;
  const people = b.totals.people;
  return {
    ...b,
    roles,
    departments,
    totals: { ...b.totals, monthly, annual: monthly * 12, perPersonMonthly: people ? monthly / people : 0 },
    costMix:
      hwTotal > 0
        ? [
            ...b.costMix,
            {
              name: "Equipment",
              monthly: hwTotal,
              info: {
                basis: "estimate" as const,
                detail: `Each person's equipment kit, spread over ${b.assumptions.hardwareLifeMonths} months. The page switch turns it on or off.`,
                source: null,
                contractId: null,
                asOf: null,
              },
            },
          ]
        : b.costMix,
    locationsIncludeHardware: false,
  };
}

// ─── Demo mode sample (made-up company, for previews only) ─────────

export const DEMO_BENCHMARK: Benchmark = {
  version: 1,
  client: "Bayou Demo Co",
  tenantId: "00000000-0000-0000-0000-000000000000",
  measuredOn: "2026-11-19",
  currency: "USD",
  assumptions: { supportRate: 125, hardwareLifeMonths: 36, hardwareSalesTax: 0, includeSupport: true, includePlatforms: true, includeHardware: false },
  totals: { people: 24, monthly: 3950, annual: 47400, perPersonMonthly: 164.58, platformsPerPersonMonthly: 31.25 },
  costMix: [
    { name: "Support", monthly: 1900, info: { basis: "measured", detail: "Twelve months of support hours at the contracted hourly rate.", source: "Service desk records", contractId: null, asOf: null } },
    { name: "NOIT security stack", monthly: 744 },
    { name: "Microsoft", monthly: 556 },
    { name: "Company platforms", monthly: 750 },
  ],
  roles: [
    { role: "Operations | Project Manager", department: "Operations", title: "Project Manager", people: 8, softwareMonthly: 74, supportHoursPerYear: 9.6, supportMonthly: 100, kit: "Standard laptop kit", kitUpfront: 2450, kitPriceComplete: true, trueCostMonthly: 174, fullyLoadedMonthly: 205.25,
      products: [
        { name: "Microsoft 365 Business Premium", category: "Microsoft", qty: 1, monthly: 22 },
        { name: "Microsoft 365 Copilot Business", category: "Microsoft / AI", qty: 1, monthly: 21 },
        { name: "Managed endpoint and MDR (NOIT)", category: "NOIT security stack", qty: 1, monthly: 29 },
        { name: "Security awareness (NOIT)", category: "NOIT security stack", qty: 1, monthly: 2 },
      ] },
    { role: "Operations | Field Technician", department: "Operations", title: "Field Technician", people: 10, softwareMonthly: 39, supportHoursPerYear: 4.8, supportMonthly: 50, kit: "Renewed laptop", kitUpfront: 830, kitPriceComplete: true, trueCostMonthly: 89, fullyLoadedMonthly: 120.25,
      products: [
        { name: "Microsoft 365 F3 (frontline)", category: "Microsoft", qty: 1, monthly: 8 },
        { name: "Managed endpoint and MDR (NOIT)", category: "NOIT security stack", qty: 1, monthly: 29 },
        { name: "Security awareness (NOIT)", category: "NOIT security stack", qty: 1, monthly: 2 },
      ] },
    { role: "Finance | Controller", department: "Finance", title: "Controller", people: 2, softwareMonthly: 53, supportHoursPerYear: 14.4, supportMonthly: 150, kit: "Standard laptop kit", kitUpfront: 2450, kitPriceComplete: true, trueCostMonthly: 203, fullyLoadedMonthly: 234.25,
      products: [
        { name: "Microsoft 365 Business Premium", category: "Microsoft", qty: 1, monthly: 22 },
        { name: "Managed endpoint and MDR (NOIT)", category: "NOIT security stack", qty: 1, monthly: 29 },
        { name: "Security awareness (NOIT)", category: "NOIT security stack", qty: 1, monthly: 2 },
      ] },
    { role: "Administration | Office Manager", department: "Administration", title: "Office Manager", people: 4, softwareMonthly: 53, supportHoursPerYear: 7.2, supportMonthly: 75, kit: "Desktop kit", kitUpfront: 1320, kitPriceComplete: false, trueCostMonthly: 128, fullyLoadedMonthly: 159.25,
      products: [
        { name: "Microsoft 365 Business Premium", category: "Microsoft", qty: 1, monthly: 22 },
        { name: "Managed endpoint and MDR (NOIT)", category: "NOIT security stack", qty: 1, monthly: 29 },
        { name: "Security awareness (NOIT)", category: "NOIT security stack", qty: 1, monthly: 2 },
      ] },
  ],
  departments: [
    { name: "Operations", people: 18, monthly: 2844.5, perPersonMonthly: 158.03, supportHours: 124.8 },
    { name: "Administration", people: 4, monthly: 637, perPersonMonthly: 159.25, supportHours: 28.8 },
    { name: "Finance", people: 2, monthly: 468.5, perPersonMonthly: 234.25, supportHours: 28.8 },
  ],
  locations: [
    { name: "Main Office", people: 14, monthly: 2304.17, perPersonMonthly: 164.58, supportHours: 105.6 },
    { name: "Yard", people: 10, monthly: 1645.83, perPersonMonthly: 164.58, supportHours: 76.8 },
  ],
  platforms: [
    { name: "Cloud backup (NOIT)", annual: 3600, perPersonMonthly: 12.5, pending: false },
    { name: "Accounting system [client paid]", annual: 5400, perPersonMonthly: 18.75, pending: false, info: { basis: "estimate", detail: "Estimated until the renewal quote arrives.", source: null, contractId: null, asOf: null } },
  ],
  seatCosts: [
    { name: "Accounting system seat", monthly: 15, departments: ["Finance"], info: { basis: "estimate", detail: "One more seat on the accounting system.", source: null, contractId: null, asOf: null } },
    { name: "Cloud backup, per user", monthly: 6, departments: [] },
  ],
  kits: [
    { name: "Standard laptop kit", upfront: 2450, complete: true },
    { name: "Renewed laptop", upfront: 830, complete: true },
    { name: "Desktop kit", upfront: 1320, complete: false },
  ],
  publishedAt: "2026-11-20T15:00:00Z",
  publishedBy: "demo",
};
