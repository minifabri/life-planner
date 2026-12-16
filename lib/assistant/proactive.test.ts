import { describe, expect, it } from "vitest";
import { BRIEF_PROMPT, shouldBrief } from "./proactive";

const base = { proactive: true, readable: 2, lastBrief: null, today: "2026-12-16" };

describe("shouldBrief", () => {
  it("parte la prima volta del giorno", () => {
    expect(shouldBrief(base)).toBe(true);
    expect(shouldBrief({ ...base, lastBrief: "2026-12-15" })).toBe(true);
  });
  it("non riparte lo stesso giorno", () => {
    expect(shouldBrief({ ...base, lastBrief: "2026-12-16" })).toBe(false);
  });
  it("non parte con i suggerimenti spenti o senza sezioni leggibili", () => {
    expect(shouldBrief({ ...base, proactive: false })).toBe(false);
    expect(shouldBrief({ ...base, readable: 0 })).toBe(false);
  });
});

describe("BRIEF_PROMPT", () => {
  it("chiede al massimo una proposta e niente invenzioni", () => {
    expect(BRIEF_PROMPT).toMatch(/al massimo una proposta/);
    expect(BRIEF_PROMPT).toMatch(/mai cose inventate/);
  });
});
