import type { DomDriver, PageSnapshot } from "../dom/types.js";
import { matchAllTargets } from "../selectors/matcher.js";
import type { SelectorProfile } from "../selectors/schema.js";
import { extractSparkVersion, parseSparkUrl } from "./urls.js";

export interface InspectReport {
  sparkVersion?: string;
  url: string;
  ids: ReturnType<typeof parseSparkUrl>;
  profileId: string;
  matched: string[];
  missing: string[];
  suggestions: string[];
  buttons: Array<{ label: string; role?: string; box: { x: number; y: number; width: number; height: number } }>;
  tabs: Array<{ label: string }>;
}

export async function inspectUi(driver: DomDriver, profile: SelectorProfile): Promise<InspectReport> {
  const snapshot = await driver.snapshot();
  return inspectSnapshot(snapshot, profile);
}

export function inspectSnapshot(snapshot: PageSnapshot, profile: SelectorProfile): InspectReport {
  const matches = matchAllTargets(profile.targets, snapshot.elements);
  const matched = Object.values(matches)
    .filter((result) => result.matched)
    .map((result) => result.target);
  const missing = Object.values(matches)
    .filter((result) => !result.matched)
    .map((result) => result.target);

  const buttons = snapshot.elements
    .filter((element) => element.visible && (element.role === "button" || element.tag === "button"))
    .slice(0, 80)
    .map((element) => ({
      label: (element.ariaLabel || element.name || element.text).trim(),
      role: element.role,
      box: element.box,
    }));
  const tabs = snapshot.elements
    .filter((element) => element.visible && element.role === "tab")
    .map((element) => ({ label: (element.ariaLabel || element.name || element.text).trim() }));

  const suggestions = missing.map((target) => {
    const nearby = buttons
      .map((button) => button.label)
      .filter(Boolean)
      .slice(0, 8)
      .join(", ");
    return `Target "${target}" missed. Visible buttons: ${nearby || "(none)"}. Update selectors/profiles or pass --selectors.`;
  });

  return {
    sparkVersion: extractSparkVersion(snapshot.versionHints, snapshot.bodyText),
    url: snapshot.url,
    ids: parseSparkUrl(snapshot.url),
    profileId: profile.id,
    matched,
    missing,
    suggestions,
    buttons,
    tabs,
  };
}
