import type { DomDriver, DomElementSnapshot } from "../dom/types.js";
import { SparkError } from "../errors.js";
import { callSparkApi, parseMaybeJson } from "./api.js";
import { APPROVAL_SCAN_SCRIPT, callSparkApiWrite } from "./mutate-api.js";

type Obj = Record<string, unknown>;

/** DOM-only click via element.click() on a marked editor element. Never sends mouse input to the canvas. */
async function clickMarked(driver: DomDriver, attr: string, id: string): Promise<void> {
  const ok = await driver.evaluate<boolean>(`(() => { const el = document.querySelector('[${attr}="${id}"]'); if (!el) return false; el.click(); return true; })()`);
  if (ok !== true) {
    throw new SparkError("SELECTOR_NOT_FOUND", `Marked element ${id} was not found for click.`);
  }
}

function labelOf(e: DomElementSnapshot): string {
  return (e.ariaLabel || e.name || e.text || "").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// spark_approve_action
// ---------------------------------------------------------------------------

export interface ApprovalCard {
  index: number;
  text: string;
  title?: string;
  functionId?: string;
  args?: unknown;
  buttons: string[];
  buttonIds: Record<string, string>;
}

export interface ApproveActionOptions {
  action?: "allow_once" | "deny";
  /** Function ids (e.g. "spark.gameBrief.update") or card titles allowed to be approved. Required for allow_once. */
  allowFunctions?: string[];
  /** Card index when more than one approval card is pending. */
  index?: number;
  dryRun?: boolean;
}

/** Approval targets that are never approved by this tool, even if allowlisted. */
const NEVER_APPROVE = /(delete|remove|destroy|clear|publish|purchase|buy|always)/i;

export async function scanApprovals(driver: DomDriver): Promise<ApprovalCard[]> {
  const cards = await driver.evaluate<ApprovalCard[] | undefined>(APPROVAL_SCAN_SCRIPT);
  return Array.isArray(cards) ? cards : [];
}

function cardMatches(card: ApprovalCard, allow: string[]): string | undefined {
  const candidates = [card.functionId, card.title].filter((v): v is string => typeof v === "string" && v.length > 0);
  for (const entry of allow) {
    const needle = entry.trim().toLowerCase();
    if (!needle) continue;
    if (candidates.some((c) => c.toLowerCase() === needle)) return entry;
  }
  return undefined;
}

export async function approveAction(driver: DomDriver, options: ApproveActionOptions = {}): Promise<Obj> {
  const action = options.action ?? "allow_once";
  if (action !== "allow_once" && action !== "deny") {
    throw new SparkError("INVALID_ARGUMENT", 'action must be "allow_once" or "deny". "Always allow" is never clicked.');
  }
  const allow = (options.allowFunctions ?? []).filter((s) => typeof s === "string" && s.trim());
  if (action === "allow_once" && allow.length === 0) {
    throw new SparkError("INVALID_ARGUMENT", "allow_once requires a non-empty allowFunctions list naming the exact function ids or card titles that may be approved.");
  }
  const cards = await scanApprovals(driver);
  if (cards.length === 0) {
    return { acted: false, pending: 0, reason: "No pending approval card (Allow once / Approve + Deny) is visible." };
  }
  let card: ApprovalCard | undefined;
  if (options.index !== undefined) {
    card = cards[options.index];
    if (!card) throw new SparkError("NOT_FOUND", `No approval card at index ${options.index}.`, { pending: cards.length });
  } else if (action === "allow_once") {
    const matches = cards.filter((c) => cardMatches(c, allow));
    if (matches.length === 0) {
      throw new SparkError("APPROVAL_NOT_ALLOWED", "No pending approval card matches allowFunctions.", {
        pending: cards.map((c) => ({ index: c.index, functionId: c.functionId, title: c.title })),
        allowFunctions: allow,
      });
    }
    if (matches.length > 1) {
      throw new SparkError("INVALID_ARGUMENT", "More than one pending card matches; pass index to choose one.", {
        matches: matches.map((c) => c.index),
      });
    }
    card = matches[0];
  } else {
    if (cards.length > 1 && allow.length === 0) {
      throw new SparkError("INVALID_ARGUMENT", "More than one approval card is pending; pass index or allowFunctions to choose which to deny.", {
        pending: cards.map((c) => ({ index: c.index, functionId: c.functionId, title: c.title })),
      });
    }
    card = allow.length ? cards.find((c) => cardMatches(c, allow)) : cards[0];
    if (!card) {
      throw new SparkError("NOT_FOUND", "No pending approval card matches allowFunctions.", {
        pending: cards.map((c) => ({ index: c.index, functionId: c.functionId, title: c.title })),
      });
    }
  }

  if (!card) {
    throw new SparkError("NOT_FOUND", "No approval card selected.");
  }
  const summary = { index: card.index, functionId: card.functionId, title: card.title, args: card.args, buttons: card.buttons };
  if (action === "allow_once") {
    const matched = cardMatches(card, allow);
    if (!matched) {
      throw new SparkError("APPROVAL_NOT_ALLOWED", "The selected approval card is not in allowFunctions.", { card: summary, allowFunctions: allow });
    }
    const ident = `${card.functionId ?? ""} ${card.title ?? ""}`;
    if (NEVER_APPROVE.test(ident)) {
      throw new SparkError("APPROVAL_NOT_ALLOWED", "Refusing to approve a delete/remove/publish/purchase-type action. Use action \"deny\" or approve it manually.", { card: summary });
    }
  }

  const wanted = action === "deny" ? /^Deny$/i : /^(Allow once|Approve)$/i;
  const buttonLabel = Object.keys(card.buttonIds).find((l) => wanted.test(l));
  if (!buttonLabel) {
    throw new SparkError("SELECTOR_NOT_FOUND", `The approval card has no ${action === "deny" ? "Deny" : "Allow once"} button.`, { card: summary });
  }
  if (options.dryRun) {
    return { acted: false, dryRun: true, action, wouldClick: buttonLabel, card: summary };
  }
  await clickMarked(driver, "data-unity-spark-mcp-approval", card.buttonIds[buttonLabel]!);
  await driver.wait(500);
  const remaining = await scanApprovals(driver);
  return { acted: true, action, clicked: buttonLabel, card: summary, pendingAfter: remaining.length };
}

// ---------------------------------------------------------------------------
// spark_restore_checkpoint
// ---------------------------------------------------------------------------

export interface RestoreCheckpointOptions {
  position: number;
  confirm?: boolean;
}

export async function restoreCheckpoint(driver: DomDriver, options: RestoreCheckpointOptions): Promise<Obj> {
  if (options.confirm !== true) {
    throw new SparkError("CONFIRM_REQUIRED", "Refusing to restore a checkpoint: pass confirm: true. Restoring rewrites the draft to an earlier Change History position.");
  }
  if (!Number.isInteger(options.position) || options.position < 0) {
    throw new SparkError("INVALID_ARGUMENT", "position must be a non-negative integer Change History position (see spark_list_checkpoints).");
  }
  const state = await callSparkApi<Obj>(driver, "app", "getAppState").catch(() => undefined);
  if (state && state.isPlaying === true) {
    throw new SparkError("INVALID_ARGUMENT", "Refusing to restore while the game is in Play mode. Stop Play first.");
  }
  const before = parseMaybeJson<Obj>(await callSparkApi(driver, "changeHistory", "list", [null, 1]));
  const headBefore = typeof before?.head === "number" ? before.head : undefined;
  if (headBefore !== undefined && options.position > headBefore) {
    throw new SparkError("NOT_FOUND", `position ${options.position} is beyond the current head ${headBefore}.`);
  }
  const result = await callSparkApiWrite(driver, "changeHistory", "restore", [options.position]);
  const after = parseMaybeJson<Obj>(await callSparkApi(driver, "changeHistory", "list", [null, 3]).catch(() => undefined));
  return {
    restored: true,
    position: options.position,
    headBefore,
    headAfter: after && typeof after.head === "number" ? after.head : undefined,
    result,
    recent: after?.entries,
  };
}

// ---------------------------------------------------------------------------
// spark_delete_save_entry
// ---------------------------------------------------------------------------

export interface DeleteSaveEntryOptions {
  key: string;
  kind?: string;
  confirm?: boolean;
  /** Exact keys that may be deleted. The key must be listed here. */
  allowKeys?: string[];
  /** Required as well when the key does not look like a test key (no "qa"/"test" in it). */
  allowProtected?: boolean;
}

export function isTestSaveKey(key: string): boolean {
  return /(^|[_.-])(qa|test)([_.-]|$)/i.test(key) || /^(vb|nvs)_qa_/i.test(key);
}

export async function deleteSaveEntry(driver: DomDriver, options: DeleteSaveEntryOptions): Promise<Obj> {
  const key = typeof options.key === "string" ? options.key.trim() : "";
  if (!key) {
    throw new SparkError("INVALID_ARGUMENT", "key is required and must not be blank.");
  }
  if (options.confirm !== true) {
    throw new SparkError("CONFIRM_REQUIRED", `Refusing to delete save entry "${key}": pass confirm: true.`);
  }
  const allow = (options.allowKeys ?? []).map((k) => String(k).trim());
  if (!allow.includes(key)) {
    throw new SparkError("INVALID_ARGUMENT", `Refusing to delete save entry "${key}": it is not listed in allowKeys.`, { allowKeys: allow });
  }
  const protectedKey = !isTestSaveKey(key);
  if (protectedKey && options.allowProtected !== true) {
    throw new SparkError("CONFIRM_REQUIRED", `Save entry "${key}" does not look like a test key (qa/test). Pass allowProtected: true to confirm deleting an authored save key.`, { key });
  }
  const kind = options.kind ?? "kv";
  const entries = (parseMaybeJson<Obj[]>(await callSparkApi(driver, "saveData", "getSaveDataEntries")) ?? []) as Obj[];
  const hit = entries.find((e) => String(e.key) === key && String(e.kind ?? "kv") === kind);
  if (!hit) {
    throw new SparkError("NOT_FOUND", `No save entry kind=${kind} key="${key}".`, {
      keys: entries.map((e) => `${String(e.kind)}:${String(e.key)}`),
    });
  }
  await callSparkApiWrite(driver, "saveData", "deleteSaveDataEntry", [kind, key]);
  const after = (parseMaybeJson<Obj[]>(await callSparkApi(driver, "saveData", "getSaveDataEntries")) ?? []) as Obj[];
  const stillThere = after.some((e) => String(e.key) === key && String(e.kind ?? "kv") === kind);
  return { deleted: !stillThere, kind, key, protectedKey, countBefore: entries.length, countAfter: after.length };
}

// ---------------------------------------------------------------------------
// spark_set_agent_mode
// ---------------------------------------------------------------------------

export interface SetAgentModeOptions {
  playtestMode?: "auto" | "guided" | "off";
  noQuestionsAsked?: "on" | "off";
  model?: string;
  thinking?: "balanced" | "deep" | "quick";
  agentMode?: "agent" | "plan";
  dryRun?: boolean;
}

interface MenuItem {
  label: string;
  role: string;
  checked?: string | null;
  visible: boolean;
  id: string;
}

const MENU_SCAN_SCRIPT = `(() => {
  const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const nodes = Array.from(document.querySelectorAll("[role=menu] [role^=menuitem], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=listbox] button, [role=dialog] [role=radio]"));
  return nodes.map((el, i) => {
    const r = el.getBoundingClientRect();
    const id = "menu-" + i;
    el.setAttribute("data-unity-spark-mcp-menu", id);
    return { label: norm(el.getAttribute("aria-label") || el.innerText || el.textContent).slice(0, 120), role: el.getAttribute("role") || el.tagName.toLowerCase(), checked: el.getAttribute("aria-checked"), visible: r.width > 0 && r.height > 0, id };
  });
})()`;

async function scanMenu(driver: DomDriver): Promise<MenuItem[]> {
  const items = await driver.evaluate<MenuItem[] | undefined>(MENU_SCAN_SCRIPT);
  return Array.isArray(items) ? items.filter((i) => i.visible) : [];
}

async function findButton(driver: DomDriver, pattern: RegExp): Promise<DomElementSnapshot | undefined> {
  const snap = await driver.snapshot();
  return snap.elements.find((e) => e.visible && !e.inTranscript && (e.tag === "button" || e.role === "button") && pattern.test(labelOf(e)));
}

async function closeMenu(driver: DomDriver): Promise<void> {
  await driver.press("Escape").catch(() => undefined);
  await driver.wait(200);
}

async function chooseFromMenu(
  driver: DomDriver,
  trigger: RegExp,
  wanted: RegExp,
  dryRun: boolean,
): Promise<Obj> {
  const button = await findButton(driver, trigger);
  if (!button) {
    throw new SparkError("SELECTOR_NOT_FOUND", `Composer control ${trigger} was not found.`);
  }
  const current = labelOf(button);
  await driver.clickElement(button.id);
  await driver.wait(400);
  const items = await scanMenu(driver);
  const hit = items.find((i) => wanted.test(i.label));
  if (!hit) {
    await closeMenu(driver);
    throw new SparkError("SELECTOR_NOT_FOUND", `Menu option ${wanted} was not found.`, { current, options: items.map((i) => i.label) });
  }
  if (hit.checked === "true") {
    await closeMenu(driver);
    return { changed: false, current, selected: hit.label, note: "Already selected." };
  }
  if (dryRun) {
    await closeMenu(driver);
    return { changed: false, dryRun: true, current, wouldSelect: hit.label, options: items.map((i) => i.label) };
  }
  await clickMarked(driver, "data-unity-spark-mcp-menu", hit.id);
  await driver.wait(400);
  const after = await findButton(driver, trigger);
  return { changed: true, before: current, selected: hit.label, after: after ? labelOf(after) : undefined };
}

async function readAgentMode(driver: DomDriver): Promise<"plan" | "agent" | undefined> {
  const snap = await driver.snapshot();
  const plan = snap.elements.some((e) => e.visible && /^Plan mode/i.test(labelOf(e)));
  return plan ? "plan" : undefined;
}

export async function setAgentMode(driver: DomDriver, options: SetAgentModeOptions): Promise<Obj> {
  const dryRun = options.dryRun === true;
  const requested = Object.entries(options).filter(([k, v]) => k !== "dryRun" && v !== undefined);
  if (requested.length === 0) {
    throw new SparkError("INVALID_ARGUMENT", "Pass at least one of playtestMode, noQuestionsAsked, model, thinking, agentMode.");
  }
  const results: Obj = {};
  if (options.playtestMode) {
    const map = { auto: /^auto( playtest)?$/i, guided: /^guided( playtest)?$/i, off: /^(off|playtest off)$/i } as const;
    results.playtestMode = await chooseFromMenu(driver, /^playtest mode/i, map[options.playtestMode], dryRun);
  }
  if (options.noQuestionsAsked) {
    const wanted = options.noQuestionsAsked === "off" ? /^off$/i : /^on\b/i;
    results.noQuestionsAsked = await chooseFromMenu(driver, /^no questions asked/i, wanted, dryRun);
  }
  if (options.model) {
    const escaped = options.model.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    results.model = await chooseFromMenu(driver, /^model:/i, new RegExp(`^${escaped}$`, "i"), dryRun);
  }
  if (options.thinking) {
    const map = { balanced: /^balanced$/i, deep: /^deep$/i, quick: /^quick$/i } as const;
    results.thinking = await chooseFromMenu(driver, /^model:/i, map[options.thinking], dryRun);
  }
  if (options.agentMode) {
    const current = await readAgentMode(driver);
    results.agentMode = {
      changed: false,
      requested: options.agentMode,
      current: current ?? "agent (no Plan chip visible)",
      code: "SELECTOR_NOT_FOUND",
      note: "No composer control for Agent/Plan mode was found in the DOM. Spark switches modes with the local slash commands /mode agent and /mode plan, which this tool does not type. Nothing was changed.",
    };
  }
  return { dryRun, results };
}
