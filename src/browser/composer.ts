import { SelectorMissError } from "../errors.js";
import type { DomDriver } from "../dom/types.js";
import { matchTarget } from "../selectors/matcher.js";
import type { SelectorProfile } from "../selectors/schema.js";

export async function dismissOverlays(driver: DomDriver, profile: SelectorProfile): Promise<number> {
  await driver.press("Escape").catch(() => undefined);
  const snapshot = await driver.snapshot();
  const dismiss = profile.targets.dismiss;
  if (!dismiss) {
    return 0;
  }
  const match = matchTarget("dismiss", dismiss, snapshot.elements);
  if (match.hit) {
    await driver.clickElement(match.hit.element.id).catch(() => undefined);
    return 1;
  }
  return 0;
}

export async function resolveTarget(
  driver: DomDriver,
  profile: SelectorProfile,
  targetId: string,
): Promise<{ id: string; label: string }> {
  const target = profile.targets[targetId];
  if (!target) {
    throw new SelectorMissError(targetId, { reason: "unknown-target" });
  }
  const snapshot = await driver.snapshot();
  const cssHits: Record<string, typeof snapshot.elements> = {};
  const maybeCss = driver as DomDriver & {
    queryCss?: (selector: string) => Promise<typeof snapshot.elements>;
  };
  if (typeof maybeCss.queryCss === "function") {
    for (const fallback of target.fallbacks) {
      if (fallback.kind === "css" && fallback.css) {
        cssHits[fallback.css] = await maybeCss.queryCss(fallback.css);
      }
    }
  }
  const match = matchTarget(targetId, target, snapshot.elements, cssHits);
  if (!match.hit) {
    throw new SelectorMissError(targetId, {
      url: snapshot.url,
      tried: match.tried,
    });
  }
  return {
    id: match.hit.element.id,
    label: match.hit.element.ariaLabel || match.hit.element.name || match.hit.element.text,
  };
}

export async function clickTarget(driver: DomDriver, profile: SelectorProfile, targetId: string): Promise<string> {
  const resolved = await resolveTarget(driver, profile, targetId);
  await driver.clickElement(resolved.id);
  return resolved.label;
}

export async function typePrompt(
  driver: DomDriver,
  profile: SelectorProfile,
  prompt: string,
  options?: { clear?: boolean },
): Promise<void> {
  await dismissOverlays(driver, profile);
  const composer = await resolveTarget(driver, profile, "composer");
  await driver.clickElement(composer.id);
  const clear = options?.clear ?? true;
  if (prompt.includes("\n")) {
    await driver.fillElement(composer.id, "", { clear: true });
    const lines = prompt.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (line) {
        await driver.typeText(line);
      }
      if (i < lines.length - 1) {
        await driver.press("Shift+Enter");
      }
    }
    return;
  }
  await driver.fillElement(composer.id, prompt, { clear });
}

export async function submitPrompt(driver: DomDriver, profile: SelectorProfile): Promise<void> {
  try {
    await clickTarget(driver, profile, "send");
  } catch {
    await driver.press("Enter");
  }
}

export async function verifyComposerCleared(driver: DomDriver, profile: SelectorProfile): Promise<boolean> {
  const snapshot = await driver.snapshot();
  const target = profile.targets.composer;
  if (!target) {
    return true;
  }
  const match = matchTarget("composer", target, snapshot.elements);
  const value = match.hit?.element.value ?? match.hit?.element.text ?? "";
  return value.trim().length === 0;
}
