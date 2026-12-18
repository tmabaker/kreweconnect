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

  it("allows a personal plan only for one person with no company information", () => {
    expect(recommend({ ...base, scope: "me", data: "public" }).plan.verdict).toBe("personal_ok");
    expect(recommend({ ...base, scope: "me", data: "internal" }).plan.verdict).toBe("business");
    expect(recommend({ ...base, scope: "team", data: "public" }).plan.verdict).toBe("business");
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
    const sample: Answers[] = [base, { ...base, data: "regulated", personal: "yes" }, { ...base, scope: "me", data: "public", personal: "unsure" }];
    for (const a of sample) {
      const r = recommend(a);
      copy.push(r.plan.headline, ...r.plan.points, ...r.path.map((s) => s.note), ...r.scored.flatMap((s) => [...s.reasons, ...s.cautions]));
    }
    for (const text of copy.filter(Boolean)) {
      expect(text, text).not.toMatch(/\s[-\u2013\u2014]\s|\u2014|\u2013/);
      for (const sentence of text.split(/(?<=[.!?])\s+/)) {
        expect(sentence, sentence).not.toMatch(/^(And|But|Or|So|Yet|Nor|For)\b/);
      }
    }
  });
});
