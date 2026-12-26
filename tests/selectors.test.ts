import { describe, expect, it } from "vitest";
import { defaultSparkElements } from "../src/dom/fake-driver.js";
import { loadDefaultProfile } from "../src/selectors/loader.js";
import { isStrictActionButton, matchTarget } from "../src/selectors/matcher.js";

describe("selector fallback and strict button matching", () => {
  const profile = loadDefaultProfile();
  const elements = defaultSparkElements();

  it("matches Send via ARIA role before CSS fallback", () => {
    const result = matchTarget("send", profile.targets.send!, elements);
    expect(result.matched).toBe(true);
    expect(result.hit?.element.id).toBe("send");
    expect(result.hit?.fallback.kind).toBe("role");
  });

  it("does not treat chat transcript Approve sentences as action buttons", () => {
    const approve = profile.targets.approve!;
    const result = matchTarget("approve", approve, elements);
    expect(result.matched).toBe(false);

    const transcriptButton = elements.find((element) => element.id === "approve-transcript");
    expect(transcriptButton).toBeDefined();
    expect(isStrictActionButton(transcriptButton!, ["Approve"])).toBe(false);
  });

  it("accepts a short exact Approve button outside the transcript", () => {
    const approveButton = {
      id: "approve",
      tag: "button",
      role: "button",
      name: "Approve",
      text: "Approve",
      ariaLabel: "Approve",
      disabled: false,
      visible: true,
      inTranscript: false,
      box: { x: 400, y: 500, width: 88, height: 32 },
    };
    expect(isStrictActionButton(approveButton, ["Approve", "Continue", "Let Spark test it", "Send", "Stop agent"])).toBe(
      true,
    );
    const result = matchTarget("approve", profile.targets.approve!, [...elements, approveButton]);
    expect(result.matched).toBe(true);
    expect(result.hit?.element.id).toBe("approve");
  });

  it("falls back from role to placeholder for the composer", () => {
    const withoutRole = elements.map((element) =>
      element.id === "composer" ? { ...element, role: undefined, name: undefined } : element,
    );
    const result = matchTarget("composer", profile.targets.composer!, withoutRole);
    expect(result.matched).toBe(true);
    expect(result.hit?.fallback.kind).toBe("placeholder");
  });
});
