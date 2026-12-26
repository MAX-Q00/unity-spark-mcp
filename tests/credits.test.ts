import { describe, expect, it } from "vitest";
import { budgetWarning, creditDelta, parseCredits } from "../src/credits/parser.js";

describe("credit parser", () => {
  it("parses comma-separated toolbar balances and daily allowance", () => {
    const parsed = parseCredits("Unity Spark  51,000 Credits  60% left today");
    expect(parsed.remaining).toBe(51000);
    expect(parsed.dailyPercentLeft).toBe(60);
  });

  it("computes before/after burn", () => {
    const before = parseCredits("51,000 Credits");
    const after = parseCredits("50,740 Credits");
    const delta = creditDelta(before, after);
    expect(delta.delta).toBe(-260);
    expect(delta.burned).toBe(260);
  });

  it("warns when remaining credits cross the threshold", () => {
    expect(budgetWarning(120, 500).warn).toBe(true);
    expect(budgetWarning(1200, 500).warn).toBe(false);
  });
});
