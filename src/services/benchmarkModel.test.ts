import { describe, expect, it } from "vitest";
import { calculate, DEMO_BENCHMARK } from "./benchmarkModel";

const b = DEMO_BENCHMARK;
const pm = b.roles[0]; // software 74, support 100, kit 2450

describe("KreweBenchmark calculator", () => {
  it("prices software and support per person by default", () => {
    const r = calculate(b, pm, { headcount: 1, includeHardware: false, includePlatforms: false });
    expect(r.perPersonMonthly).toBeCloseTo(174, 2);
    expect(r.firstYear).toBeCloseTo(174 * 12, 2);
  });

  it("adds the company platform share when asked", () => {
    const r = calculate(b, pm, { headcount: 1, includeHardware: false, includePlatforms: true });
    expect(r.perPersonMonthly).toBeCloseTo(pm.fullyLoadedMonthly, 2);
  });

  it("spreads equipment over its life monthly and pays it up front in the first year", () => {
    const r = calculate(b, pm, { headcount: 2, includeHardware: true, includePlatforms: false });
    expect(r.perPersonMonthly).toBeCloseTo(174 + 2450 / 36, 2);
    expect(r.hardwareUpfront).toBe(4900);
    expect(r.firstYear).toBeCloseTo((174 * 12 + 2450) * 2, 2);
    expect(r.monthly).toBeCloseTo(r.perPersonMonthly * 2, 2);
  });

  it("treats a blank or negative headcount as zero", () => {
    expect(calculate(b, pm, { headcount: -3, includeHardware: false, includePlatforms: false }).monthly).toBe(0);
    expect(calculate(b, pm, { headcount: NaN, includeHardware: false, includePlatforms: false }).monthly).toBe(0);
  });

  it("demo totals agree with their roles", () => {
    const monthly = b.roles.reduce((a, r) => a + r.fullyLoadedMonthly * r.people, 0);
    expect(monthly).toBeCloseTo(b.totals.monthly, 1);
    expect(b.costMix.reduce((a, c) => a + c.monthly, 0)).toBeCloseTo(b.totals.monthly, 1);
  });
});
