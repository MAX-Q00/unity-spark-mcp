import { clickTarget, resolveTarget } from "../browser/composer.js";
import type { DomDriver, DomElementSnapshot, PageSnapshot } from "../dom/types.js";
import { SparkError, errorMessage } from "../errors.js";
import { log } from "../logger.js";
import { elementLabel, matchTarget } from "../selectors/matcher.js";
import type { SelectorProfile } from "../selectors/schema.js";

export interface ClearSaveOptions {
  /** Must be exactly true; clearing save data is irreversible. */
  confirm?: boolean;
  /** Stop Play mode first when the game is running. Default false. */
  stopIfPlaying?: boolean;
}

export interface ClearSaveResult {
  cleared: boolean;
  stoppedPlay: boolean;
  clicked: string[];
  notes?: string[];
}

/**
 * Finds the visible "Clear" confirmation button that sits inside a visible dialog whose text
 * mentions clearing save data. Returns undefined when the driver cannot evaluate (e.g. the fake
 * driver), so callers fall back to the guarded selector target.
 */
const CONFIRM_IN_DIALOG_SCRIPT = `(() => {
  const vis = (el) => { const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const dialogs = Array.from(document.querySelectorAll("[role='dialog'], [role='alertdialog'], dialog[open]")).filter(vis);
  if (dialogs.length === 0) return { dialogFound: false, clearButtons: [] };
  const relevant = dialogs.filter((d) => /clear game save data|save data/i.test(d.innerText || d.textContent || ''));
  const ids = [];
  for (const dialog of relevant) {
    for (const el of Array.from(dialog.querySelectorAll("button, [role='button']"))) {
      if (!vis(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const label = (el.getAttribute('aria-label') || el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (label.toLowerCase() !== 'clear') continue;
      const id = el.getAttribute('data-unity-spark-mcp-id');
      if (id) ids.push(id);
    }
  }
  return { dialogFound: relevant.length > 0, clearButtons: ids };
})()`;

interface ConfirmScope {
  dialogFound: boolean;
  clearButtons: string[];
}

function findTarget(profile: SelectorProfile, id: string, elements: DomElementSnapshot[]): DomElementSnapshot | undefined {
  const target = profile.targets[id];
  if (!target) {
    return undefined;
  }
  return matchTarget(id, target, elements).hit?.element;
}

/**
 * Play mode heuristic: Spark replaces Play with Stop while the game runs, so the game is
 * considered running when the stopPlay target matches and the play target does not.
 */
export function isGameRunning(profile: SelectorProfile, snapshot: PageSnapshot): boolean {
  const stop = findTarget(profile, "stopPlay", snapshot.elements);
  if (!stop) {
    return false;
  }
  const play = findTarget(profile, "play", snapshot.elements);
  return !play;
}

async function waitFor(
  driver: DomDriver,
  predicate: (snapshot: PageSnapshot) => boolean,
  attempts = 10,
  intervalMs = 250,
): Promise<PageSnapshot> {
  let snapshot = await driver.snapshot();
  for (let i = 0; i < attempts && !predicate(snapshot); i += 1) {
    await driver.wait(intervalMs);
    snapshot = await driver.snapshot();
  }
  return snapshot;
}

async function closeMenus(driver: DomDriver): Promise<void> {
  await driver.press("Escape").catch(() => undefined);
}

/**
 * Clear the browser-local game save data for the open project via the Unity Spark menu.
 * Docs flow: game must not be running -> Unity Spark logo -> "Clear game save data" -> "Clear".
 * Irreversible. Selectors are docs-based, pending live verification.
 */
export async function clearSaveData(
  driver: DomDriver,
  profile: SelectorProfile,
  options: ClearSaveOptions = {},
): Promise<ClearSaveResult> {
  if (options.confirm !== true) {
    throw new SparkError(
      "CONFIRM_REQUIRED",
      "Refusing to clear game save data: pass confirm: true (CLI: --confirm). Clearing game save data is irreversible and deletes the browser-local save data for this project.",
    );
  }
  const clicked: string[] = [];
  const notes: string[] = [];
  let stoppedPlay = false;

  let snapshot = await driver.snapshot();
  if (isGameRunning(profile, snapshot)) {
    if (!options.stopIfPlaying) {
      throw new SparkError(
        "GAME_RUNNING",
        "The game is in Play mode, and Clear game save data is unavailable while the game runs. Stop the game first (or pass stopIfPlaying: true / --stop-if-playing).",
      );
    }
    const stop = findTarget(profile, "stopPlay", snapshot.elements);
    if (!stop) {
      throw new SparkError("GAME_RUNNING", "The game is in Play mode but the Stop control was not found.");
    }
    await driver.clickElement(stop.id);
    clicked.push("stopPlay");
    stoppedPlay = true;
    snapshot = await waitFor(driver, (snap) => !isGameRunning(profile, snap));
    if (isGameRunning(profile, snapshot)) {
      throw new SparkError("GAME_RUNNING", "Clicked Stop but the game still appears to be in Play mode; save data was not cleared.");
    }
  }

  const menu = await resolveTarget(driver, profile, "sparkMenu").catch((error: unknown) => {
    throw new SparkError(
      "SELECTOR_MISS",
      `Could not find the Unity Spark logo / menu button (sparkMenu): ${errorMessage(error)}`,
    );
  });
  await driver.clickElement(menu.id);
  clicked.push("sparkMenu");

  snapshot = await waitFor(driver, (snap) => Boolean(findTarget(profile, "clearSaveData", snap.elements)));
  const item = findTarget(profile, "clearSaveData", snapshot.elements);
  if (!item) {
    await closeMenus(driver);
    const disabledItem = snapshot.elements.find(
      (element) => element.visible && /^clear game save data$/i.test(elementLabel(element)) && element.disabled,
    );
    throw new SparkError(
      "SELECTOR_MISS",
      disabledItem
        ? '"Clear game save data" is present but disabled (it is unavailable while the game runs). Stop the game and try again.'
        : 'Menu item "Clear game save data" was not found in the Unity Spark menu.',
    );
  }
  await driver.clickElement(item.id);
  clicked.push("clearSaveData");

  let confirmId: string | undefined;
  for (let i = 0; i < 10 && !confirmId; i += 1) {
    if (i > 0) {
      await driver.wait(250);
    }
    snapshot = await driver.snapshot();
    confirmId = await resolveConfirm(driver, profile, snapshot);
  }
  if (!confirmId) {
    await closeMenus(driver);
    throw new SparkError(
      "SELECTOR_MISS",
      'The "Clear" confirmation button was not found inside the Clear game save data dialog; save data was not cleared.',
    );
  }
  await driver.clickElement(confirmId);
  clicked.push("clearSaveConfirm");
  await driver.wait(500);
  log.debug("Cleared game save data via the Unity Spark menu");
  notes.push("Cleared browser-local game save data for this project. This cannot be undone.");
  return { cleared: true, stoppedPlay, clicked, notes };
}

async function resolveConfirm(
  driver: DomDriver,
  profile: SelectorProfile,
  snapshot: PageSnapshot,
): Promise<string | undefined> {
  let scope: ConfirmScope | undefined;
  try {
    scope = await driver.evaluate<ConfirmScope | undefined>(CONFIRM_IN_DIALOG_SCRIPT);
  } catch {
    scope = undefined;
  }
  if (scope && typeof scope === "object" && Array.isArray(scope.clearButtons)) {
    // Live DOM: only accept a "Clear" button inside the save-data confirmation dialog.
    return scope.clearButtons.find((candidate) =>
      snapshot.elements.some((element) => element.id === candidate && !element.inTranscript),
    );
  }
  const hit = findTarget(profile, "clearSaveConfirm", snapshot.elements);
  return hit?.id;
}

export interface SparkBannerStatus {
  offline: boolean;
  atCapacity: boolean;
}

function normalizeText(value: string): string {
  return value.replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\s+/g, " ");
}

/** Detect Spark status banners from page text: "You're offline" and "Unity Spark is at capacity". */
export function detectSparkBanners(snapshot: Pick<PageSnapshot, "bodyText" | "elements">): SparkBannerStatus {
  const parts = [snapshot.bodyText ?? ""];
  for (const element of snapshot.elements ?? []) {
    if (element.visible) {
      parts.push(element.text ?? "", element.ariaLabel ?? "", element.name ?? "");
    }
  }
  const text = normalizeText(parts.join(" \n "));
  const offline = /\byou(?:'re| are) offline\b/i.test(text);
  const atCapacity = /\bunity spark is at capacity\b/i.test(text);
  return { offline, atCapacity };
}

