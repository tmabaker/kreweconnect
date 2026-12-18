import { describe, expect, it } from "vitest";
import {
  missingQuestions,
  OPTIONS,
  QUESTIONS,
  recommend,
  ROLE_IDEAS,
  summaryText,
  type Answers,
  type OptionKey,
} from "./advisorModel";

const base: Answers = {
  scope: "company",
  microsoft: "m365",
  data: "internal",
  work: ["email", "office", "files"],
  tasks: ["communicate", "write"],
  role: "operations",
  experience: "tried",
  invest: "seat",
  support: "partner",
  personal: "no",
};

const fitOf = (a: Answers, k: OptionKey) => recommend(a).scored.find((s) => s.key === k)!;

describe("KreweAIM Advisor", () => {
  it("knows when every question is answered", () => {
    expect(missingQuestions(base)).toEqual([]);
    expect(recommend(base).complete).toBe(true);
    expect(missingQuestions({ ...base, tasks: [] })).toEqual(["tasks"]);
    expect(missingQuestions({})).toHaveLength(QUESTIONS.length);
  });

  it("starts a Microsoft 365 company with Copilot, licensing the heavy Office users when they will invest", () => {
    const r = recommend(base);
    expect(r.path[0].label).toBe("Start here");
    expect(r.path[0].options).toEqual(["copilot_chat", "m365_copilot"]);
  });

  it("starts with Copilot Chat alone when there is no new spend", () => {
    const r = recommend({ ...base, invest: "none" });
    expect(r.path[0].options).toEqual(["copilot_chat"]);
    expect(fitOf({ ...base, invest: "none" }, "m365_copilot").cautions.join(" ")).toMatch(/paid license/);
  });

  it("never recommends Copilot without Microsoft 365", () => {
    const a: Answers = { ...base, microsoft: "google" };
    expect(fitOf(a, "m365_copilot").score).toBe(0);
    expect(fitOf(a, "copilot_chat").fit).toBe("not_now");
    const r = recommend(a);
    expect(r.path[0].options.some((k) => k === "chatgpt" || k === "claude")).toBe(true);
  });

  it("leans to Claude for long writing and code, and to ChatGPT for images, voice and research", () => {
    const writer = recommend({ ...base, microsoft: "google", tasks: ["write", "build"], work: ["code"] });
    expect(writer.path[0].options).toEqual(["claude"]);
    const creator = recommend({ ...base, microsoft: "google", tasks: ["create", "research"], work: ["web"] });
    expect(creator.path[0].options).toEqual(["chatgpt"]);
  });

  it("shows both assistants when they score close together", () => {
    const r = recommend({ ...base, microsoft: "other", tasks: ["analyze"], work: ["web"], role: "owner" });
    expect(r.path[0].options).toEqual(["chatgpt", "claude"]);
  });

  it("makes custom agents a fit now for automation across business systems with a partner and a project", () => {
    const a: Answers = { ...base, tasks: ["automate"], work: ["lob"], invest: "project", support: "partner" };
    expect(fitOf(a, "custom_agents").fit).toBe("strong");
    const last = recommend(a).path.slice(-1)[0];
    expect(last.options).toContain("custom_agents");
    expect(last.label).toMatch(/fit now/);
  });

  it("keeps custom agents as a later step for a first time user with no help", () => {
    const a: Answers = { ...base, experience: "new", support: "self", invest: "none", tasks: ["communicate"] };
    expect(["later", "not_now"]).toContain(fitOf(a, "custom_agents").fit);
    expect(fitOf(a, "custom_agents").cautions.join(" ")).toMatch(/IT partner/);
  });

  it("brings private models forward for regulated information", () => {
    const a: Answers = { ...base, data: "regulated", invest: "project", support: "partner" };
    expect(fitOf(a, "private_models").fit).toBe("strong");
    expect(recommend(a).path.slice(-1)[0].options).toContain("private_models");
    expect(recommend(base).path.flatMap((s) => s.options)).not.toContain("private_models");
  });

  it("never recommends a personal subscription for business information, even for one person and public information", () => {
    for (const scope of ["me", "team", "company"] as const) {
      for (const data of ["public", "internal", "confidential", "regulated"] as const) {
        const plan = recommend({ ...base, scope, data }).plan;
        expect(plan.verdict).toBe("business");
        expect(plan.points[0]).toMatch(/Never put business information/);
      }
    }
    expect(recommend({ ...base, scope: "me" }).plan.points.join(" ")).toMatch(/Working on your own still counts/);
  });

  it("names personal plans only as a warning", () => {
    for (const o of Object.values(OPTIONS)) {
      if (o.personalPlans) expect(o.personalPlans).toMatch(/Keep every piece of business information out of them/);
    }
  });

  it("names the agent runtimes and vendor agents NOIT works with", () => {
    expect(OPTIONS.custom_agents.summary).toMatch(/OpenClaw, NVIDIA NemoClaw, Hermes Agent/);
    expect(OPTIONS.custom_agents.summary).toMatch(/Codex and Dots/);
    expect(OPTIONS.custom_agents.summary).toMatch(/Claude and Duet/);
    expect(OPTIONS.custom_agents.summary).not.toMatch(/NeuroClaw/);
  });

  it("flags personal accounts already in use for work", () => {
    expect(recommend({ ...base, personal: "yes" }).plan.points.join(" ")).toMatch(/AI policy/);
  });

  it("is deterministic and fits its summary in a request note", () => {
    expect(recommend(base)).toEqual(recommend(base));
    const text = summaryText(base, recommend(base));
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text).toMatch(/Start here: Microsoft 365 Copilot Chat or Microsoft 365 Copilot/);
  });

  it("steers setup and connections to NOIT for every set of answers", () => {
    for (const a of [base, {}, { ...base, support: "inhouse" as const }, { ...base, microsoft: "none" as const }]) {
      const setup = recommend(a).setup.points.join(" ");
      expect(setup).toMatch(/Let NOIT Group create your business AI accounts/);
      expect(setup).toMatch(/Do not connect AI to Microsoft 365/);
      expect(setup).toMatch(/Never paste a password, API key/);
    }
    expect(recommend({ ...base, support: "self" }).setup.points.join(" ")).toMatch(/nobody in particular/);
    expect(recommend(base).setup.points.join(" ")).toMatch(/files shared too widely/);
    expect(recommend({ ...base, microsoft: "google" }).setup.points.join(" ")).toMatch(/Dots in ChatGPT and Duet in Claude/);
  });

  it("keeps every score between 0 and 100", () => {
    for (const s of recommend({}).scored) {
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(100);
    }
  });

  it("follows NOIT's writing rules in every piece of copy", () => {
    const copy: string[] = [
      ...QUESTIONS.flatMap((q) => [q.prompt, q.help ?? "", ...q.choices.flatMap((c) => [c.label, c.hint ?? ""])]),
      ...Object.values(OPTIONS).flatMap((o) => [o.summary, o.businessPlans, o.personalPlans ?? ""]),
      ...Object.values(ROLE_IDEAS).flat(),
    ];
    const sample: Answers[] = [
      base,
      { ...base, data: "regulated", personal: "yes", support: "self" },
      { ...base, scope: "me", data: "public", personal: "unsure", support: "inhouse", microsoft: "google" },
    ];
    for (const a of sample) {
      const r = recommend(a);
      copy.push(r.plan.headline, ...r.plan.points, r.setup.headline, ...r.setup.points, ...r.path.map((s) => s.note), ...r.scored.flatMap((s) => [...s.reasons, ...s.cautions]));
    }
    for (const text of copy.filter(Boolean)) {
      expect(text, text).not.toMatch(/\s[-\u2013\u2014]\s|\u2014|\u2013/);
      for (const sentence of text.split(/(?<=[.!?])\s+/)) {
        expect(sentence, sentence).not.toMatch(/^(And|But|Or|So|Yet|Nor|For)\b/);
      }
    }
  });
});
