import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { clickTarget, dismissOverlays, submitPrompt, typePrompt, verifyComposerCleared } from "../browser/composer.js";
import { BrowserSession } from "../browser/session.js";
import type { RuntimeConfig } from "../config.js";
import { parseCredits, creditDelta, budgetWarning, type CreditBalance } from "../credits/parser.js";
import type { DomDriver } from "../dom/types.js";
import { CreditBudgetError, SparkError, errorMessage } from "../errors.js";
import { log } from "../logger.js";
import { ProcedureLogger, type ProcedureEntry } from "../procedure/logger.js";
import { loadSelectorProfile } from "../selectors/loader.js";
import { matchTarget } from "../selectors/matcher.js";
import type { SelectorProfile } from "../selectors/schema.js";
import { sleep } from "../util/sleep.js";
import { ScreenRecorder } from "../video/recorder.js";
import { blurScreenshotRegions, type RedactBox } from "../video/redact.js";
import { parseConsoleText, type ConsoleReport } from "./console.js";
import { inspectUi, type InspectReport } from "./inspector.js";
import {
  exportProject,
  listAssets,
  publishProject,
  readScript,
  type ExportOptions,
  type ListAssetsOptions,
  type PublishOptions,
  type ReadScriptOptions,
} from "./project-tools.js";
import { parseSparkUrl } from "./urls.js";
import * as inspectApi from "./inspect-api.js";
import * as controls from "./controls.js";
import * as saveSnapshots from "./save-snapshots.js";
import {
  clearSaveData,
  detectSparkBanners,
  type ClearSaveOptions,
} from "./clear-save.js";

export interface SparkRuntimeOptions {
  config: RuntimeConfig;
  driver?: DomDriver;
  profile?: SelectorProfile;
}

export interface PromptOptions {
  waitForCompletion?: boolean;
  autoApprove?: boolean;
  timeoutSec?: number;
  trackCredits?: boolean;
  clearComposer?: boolean;
}

export interface PlaytestOptions {
  mode?: "auto" | "live";
  inputs?: Array<{ key?: string; holdMs?: number; click?: { x: number; y: number } }>;
  screenshots?: boolean;
  durationSec?: number;
  /** Required (true) for mode "live" or any inputs: those drive the WebGL canvas. */
  allowCanvasInput?: boolean;
}

export class SparkRuntime {
  readonly config: RuntimeConfig;
  readonly procedure: ProcedureLogger;
  readonly recorder: ScreenRecorder;
  private session?: BrowserSession;
  private driver?: DomDriver;
  private profile?: SelectorProfile;
  private lastCredits?: CreditBalance;
  private creditHistory: Array<{ at: string; remaining?: number; burned?: number; prompt?: string }> = [];
  private ownsDriver = false;

  constructor(private readonly options: SparkRuntimeOptions) {
    this.config = options.config;
    this.driver = options.driver;
    this.profile = options.profile;
    this.procedure = new ProcedureLogger(options.config.procedureLogPath);
    this.recorder = new ScreenRecorder({
      outputDir: options.config.recordingDir,
      stateDir: options.config.stateDir,
      minFreeBytes: options.config.minFreeBytes,
    });
  }

  async ensureReady(): Promise<DomDriver> {
    if (!this.profile) {
      this.profile = await loadSelectorProfile(this.config.selectorsPath);
    }
    if (this.driver) {
      return this.driver;
    }
    this.session = new BrowserSession({
      cdpEndpoint: this.config.cdpEndpoint,
      profileDir: this.config.profileDir,
      sparkUrl: this.config.sparkUrl,
      headless: this.config.headless,
      autoLaunch: this.config.autoLaunch,
      browserProfileDir: this.config.browserProfileDir,
    });
    this.driver = await this.session.connect();
    this.ownsDriver = true;
    return this.driver;
  }

  getProfile(): SelectorProfile {
    if (!this.profile) {
      throw new Error("Selector profile is not loaded");
    }
    return this.profile;
  }

  async close(): Promise<void> {
    if (this.ownsDriver) {
      await this.session?.disconnect();
    }
  }

  async status(): Promise<Record<string, unknown>> {
    const driver = await this.ensureReady();
    const snapshot = await driver.snapshot();
    const credits = parseCredits(snapshot.bodyText);
    this.lastCredits = credits;
    const profile = this.getProfile();
    const stop = profile.targets.stopAgent
      ? matchTarget("stopAgent", profile.targets.stopAgent, snapshot.elements)
      : undefined;
    const inspect = await inspectUi(driver, profile);
    const consoleGuess = parseConsoleText(snapshot.bodyText);
    return {
      connected: true,
      url: snapshot.url,
      ids: parseSparkUrl(snapshot.url),
      sparkVersion: inspect.sparkVersion,
      busy: Boolean(stop?.matched),
      idle: !stop?.matched,
      credits,
      creditWarning: budgetWarning(credits.remaining, this.config.creditWarnThreshold),
      consoleErrorCount: consoleGuess.errorCount,
      ...detectSparkBanners(snapshot),
      recorder: this.recorder.status(),
    };
  }

  async inspect(): Promise<InspectReport> {
    const driver = await this.ensureReady();
    return inspectUi(driver, this.getProfile());
  }

  async listProjects(): Promise<Array<{ name: string; id?: string }>> {
    const driver = await this.ensureReady();
    if (!driver.url().includes("spark.unity.com") || /\/(project|draft|editor)/i.test(driver.url())) {
      await driver.goto(this.config.sparkUrl);
      await driver.wait(800);
    }
    const snapshot = await driver.snapshot();
    const names = snapshot.elements
      .filter((element) => element.visible && (element.role === "link" || element.tag === "a" || element.role === "button"))
      .map((element) => (element.name || element.text).trim())
      .filter((name) => name && !/create project|search|sort|my projects|credits|account/i.test(name));
    return [...new Set(names)].slice(0, 50).map((name) => ({ name }));
  }

  async createProject(name: string): Promise<{ name: string; url: string }> {
    const driver = await this.ensureReady();
    const profile = this.getProfile();
    if (!/spark\.unity\.com\/?$/.test(driver.url()) && !driver.url().endsWith("spark.unity.com")) {
      await driver.goto(this.config.sparkUrl);
      await driver.wait(800);
    }
    await dismissOverlays(driver, profile);
    await clickTarget(driver, profile, "createProject");
    await driver.wait(400);
    await typeInto(driver, profile, "projectName", name);
    await clickTarget(driver, profile, "confirmCreate");
    await driver.wait(1200);
    return { name, url: driver.url() };
  }

  async openProject(query: string): Promise<{ query: string; url: string }> {
    const driver = await this.ensureReady();
    const profile = this.getProfile();
    if (/^https?:\/\//i.test(query)) {
      await driver.goto(query);
      await driver.wait(800);
      return { query, url: driver.url() };
    }
    await driver.goto(this.config.sparkUrl);
    await driver.wait(600);
    try {
      await typeInto(driver, profile, "searchProjects", query);
      await driver.wait(400);
    } catch {
      log.debug("Project search box not found; scanning visible project names");
    }
    const snapshot = await driver.snapshot();
    const hit = snapshot.elements.find((element) => {
      const label = (element.name || element.text).trim().toLowerCase();
      return element.visible && label === query.toLowerCase();
    });
    if (!hit) {
      throw new Error(`Project "${query}" was not found on the Home screen.`);
    }
    await driver.clickElement(hit.id);
    await driver.wait(1000);
    return { query, url: driver.url() };
  }

  async importAssets(paths: string[]): Promise<{ imported: string[]; method: string; verified: string[] }> {
    const driver = await this.ensureReady();
    const profile = this.getProfile();
    await dismissOverlays(driver, profile);
    try {
      await clickTarget(driver, profile, "editorLayout");
    } catch {
      // Chat layout can still accept drops into Assets.
    }
    try {
      await clickTarget(driver, profile, "projectTab");
      await clickTarget(driver, profile, "assetsFolder");
    } catch {
      log.debug("Project/Assets targets were not both available before import");
    }
    const upload = await driver.uploadFiles(paths);
    await driver.wait(1000);
    const snapshot = await driver.snapshot();
    const verified = paths
      .map((path) => basename(path))
      .filter((name) => snapshot.bodyText.includes(name) || snapshot.elements.some((el) => (el.text || "").includes(name)));
    return { imported: paths.map((path) => basename(path)), method: upload.method, verified };
  }

  async sendPrompt(prompt: string, options: PromptOptions = {}): Promise<Record<string, unknown>> {
    const driver = await this.ensureReady();
    const profile = this.getProfile();
    const trackCredits = options.trackCredits ?? true;
    const beforeSnap = await driver.snapshot();
    const before = parseCredits(beforeSnap.bodyText);
    await typePrompt(driver, profile, prompt, { clear: options.clearComposer ?? true });
    await submitPrompt(driver, profile);
    await driver.wait(400);
    const submitted = await verifyComposerCleared(driver, profile);
    let completion: Record<string, unknown> | undefined;
    if (options.waitForCompletion ?? true) {
      completion = await this.waitForTurn({
        autoApprove: options.autoApprove ?? false,
        timeoutSec: options.timeoutSec ?? 180,
      });
    }
    const afterSnap = await driver.snapshot();
    const after = parseCredits(afterSnap.bodyText);
    const delta = trackCredits ? creditDelta(before, after) : undefined;
    this.lastCredits = after;
    this.creditHistory.push({
      at: new Date().toISOString(),
      remaining: after.remaining,
      burned: delta?.burned,
      prompt: prompt.slice(0, 120),
    });
    return {
      submitted,
      prompt,
      creditsBefore: before,
      creditsAfter: after,
      creditDelta: delta,
      warning: budgetWarning(after.remaining, this.config.creditWarnThreshold),
      completion,
    };
  }

  async stopAgent(): Promise<{ stopped: boolean; label?: string }> {
    const driver = await this.ensureReady();
    try {
      const label = await clickTarget(driver, this.getProfile(), "stopAgent");
      return { stopped: true, label };
    } catch (error) {
      return { stopped: false, label: errorMessage(error) };
    }
  }

  async playtest(options: PlaytestOptions = {}): Promise<Record<string, unknown>> {
    const driver = await this.ensureReady();
    const profile = this.getProfile();
    const shots: string[] = [];
    const wantsCanvasInput = options.mode === "live" || (options.inputs?.length ?? 0) > 0;
    if (wantsCanvasInput && options.allowCanvasInput !== true) {
      throw new SparkError(
        "CANVAS_INPUT_BLOCKED",
        "Refusing canvas input: mode 'live' and inputs send keyboard/mouse/Pointer Lock events to the WebGL canvas, which can lock and move the user's cursor. Use mode 'auto' (Spark's own auto-playtest), or pass allowCanvasInput: true only when the user explicitly asked for canvas input.",
      );
    }
    if ((options.mode ?? "auto") === "auto") {
      try {
        await clickTarget(driver, profile, "letSparkTest");
      } catch {
        await this.sendPrompt("/playtest", { waitForCompletion: true, autoApprove: true, timeoutSec: 180 });
      }
    } else {
      await clickTarget(driver, profile, "play");
      await driver.wait(800);
      const inputs = options.inputs ?? [
        { key: "w", holdMs: 400 },
        { key: " ", holdMs: 80 },
        { key: "d", holdMs: 300 },
      ];
      for (const input of inputs) {
        if (input.key) {
          await driver.keyDown(input.key === " " ? "Space" : input.key);
          await driver.wait(input.holdMs ?? 120);
          await driver.keyUp(input.key === " " ? "Space" : input.key);
        }
        if (input.click) {
          await driver.clickPoint(input.click);
        }
      }
      if (options.screenshots ?? true) {
        const shot = await this.screenshot({ type: "jpeg" });
        shots.push(shot.path);
      }
      try {
        await clickTarget(driver, profile, "stopPlay");
      } catch {
        await driver.press("Escape");
      }
    }
    return { mode: options.mode ?? "auto", screenshots: shots };
  }

  async getConsole(): Promise<ConsoleReport> {
    const driver = await this.ensureReady();
    const profile = this.getProfile();
    try {
      await clickTarget(driver, profile, "editorLayout");
    } catch {
      // already in a layout that can show Console
    }
    try {
      await clickTarget(driver, profile, "consoleTab");
      await driver.wait(300);
    } catch {
      log.debug("Console tab was not found; parsing visible page text");
    }
    const snapshot = await driver.snapshot();
    return parseConsoleText(snapshot.bodyText);
  }

  async getCredits(): Promise<Record<string, unknown>> {
    const driver = await this.ensureReady();
    const snapshot = await driver.snapshot();
    const credits = parseCredits(snapshot.bodyText);
    this.lastCredits = credits;
    return {
      credits,
      warning: budgetWarning(credits.remaining, this.config.creditWarnThreshold),
      history: this.creditHistory,
    };
  }

  async screenshot(options?: {
    fullPage?: boolean;
    type?: "png" | "jpeg";
    redact?: RedactBox[];
    outputPath?: string;
  }): Promise<{ path: string; mimeType: string; base64: string }> {
    const driver = await this.ensureReady();
    const type = options?.type ?? "png";
    const buffer = await driver.screenshot({ fullPage: options?.fullPage, type, quality: 80 });
    await mkdir(this.config.stateDir, { recursive: true });
    const path =
      options?.outputPath ?? join(this.config.stateDir, `shot-${Date.now()}.${type === "jpeg" ? "jpg" : "png"}`);
    if (options?.redact && options.redact.length > 0) {
      await blurScreenshotRegions(buffer, options.redact, path);
    } else {
      await writeFile(path, buffer);
    }
    return {
      path,
      mimeType: type === "jpeg" ? "image/jpeg" : "image/png",
      base64: buffer.toString("base64"),
    };
  }

  async publish(options: PublishOptions = {}) {
    const driver = await this.ensureReady();
    return publishProject(driver, this.getProfile(), options);
  }

  async listAssets(options: ListAssetsOptions = {}) {
    const driver = await this.ensureReady();
    return listAssets(driver, this.getProfile(), options);
  }

  async readScript(options: ReadScriptOptions) {
    const driver = await this.ensureReady();
    return readScript(driver, this.getProfile(), options);
  }

  async exportProject(options: ExportOptions = {}) {
    const driver = await this.ensureReady();
    return exportProject(driver, this.getProfile(), { stateDir: this.config.stateDir }, options);
  }

  async clearSaveData(options: ClearSaveOptions = {}) {
    if (options.confirm !== true) {
      // Refuse before touching the browser at all.
      throw new SparkError(
        "CONFIRM_REQUIRED",
        "Refusing to clear game save data: pass confirm: true (CLI: --confirm). Clearing game save data is irreversible and deletes the browser-local save data for this project.",
      );
    }
    const driver = await this.ensureReady();
    return clearSaveData(driver, this.getProfile(), options);
  }

  async getAppState() {
    return inspectApi.getAppState(await this.ensureReady());
  }

  async listScripts(options: { filter?: string } = {}) {
    return inspectApi.listScripts(await this.ensureReady(), options);
  }

  async getScript(options: { name: string; outline?: boolean; startLine?: number; endLine?: number }) {
    return inspectApi.getScript(await this.ensureReady(), options);
  }

  async searchScripts(options: { query: string; limit?: number }) {
    return inspectApi.searchScripts(await this.ensureReady(), options);
  }

  async getHierarchy(options: { parentId?: string; query?: string; mode?: "name" | "type"; limit?: number } = {}) {
    return inspectApi.getHierarchy(await this.ensureReady(), options);
  }

  async inspectObject(options: { instanceId?: string; name?: string; component?: string }) {
    return inspectApi.inspectObject(await this.ensureReady(), options);
  }

  async listLibrary(options: { folderGuid?: string; query?: string; limit?: number } = {}) {
    return inspectApi.listLibraryAssets(await this.ensureReady(), options);
  }

  async listChecks(options: { includeSpec?: boolean } = {}) {
    return inspectApi.listChecks(await this.ensureReady(), options);
  }

  async validateDraft() {
    return inspectApi.validateDraft(await this.ensureReady());
  }

  async listSaveData(options: { prefix?: string; includeValues?: boolean } = {}) {
    return inspectApi.listSaveData(await this.ensureReady(), options);
  }
  async snapshotSaveData(options: saveSnapshots.SnapshotSaveOptions = {}) {
    return saveSnapshots.snapshotSaveData(await this.ensureReady(), this.config.stateDir, options);
  }

  async diffSaveData(options: saveSnapshots.DiffSaveOptions) {
    return saveSnapshots.diffSaveData(await this.ensureReady(), this.config.stateDir, options);
  }

  async restoreSaveData(options: saveSnapshots.RestoreSaveOptions) {
    saveSnapshots.assertRestoreRequested(options);
    return saveSnapshots.restoreSaveData(await this.ensureReady(), this.config.stateDir, options);
  }

  async getPublishState() {
    return inspectApi.getPublishState(await this.ensureReady());
  }

  async listCheckpoints(options: { limit?: number; includeMarkers?: boolean } = {}) {
    return inspectApi.listCheckpoints(await this.ensureReady(), options);
  }

  async getSparkConsole(options: { level?: "error" | "warning" | "log" } = {}) {
    return inspectApi.getSparkConsole(await this.ensureReady(), options);
  }

  async getAgentControls() {
    return inspectApi.getAgentControls(await this.ensureReady());
  }

  async approveAction(options: controls.ApproveActionOptions = {}) {
    return controls.approveAction(await this.ensureReady(), options);
  }

  async restoreCheckpoint(options: controls.RestoreCheckpointOptions) {
    return controls.restoreCheckpoint(await this.ensureReady(), options);
  }

  async deleteSaveEntry(options: controls.DeleteSaveEntryOptions) {
    return controls.deleteSaveEntry(await this.ensureReady(), options);
  }

  async setAgentMode(options: controls.SetAgentModeOptions) {
    return controls.setAgentMode(await this.ensureReady(), options);
  }

  async logProcedure(entry: ProcedureEntry): Promise<ProcedureEntry> {
    return this.procedure.append(entry);
  }

  async waitForTurn(options: { autoApprove: boolean; timeoutSec: number }): Promise<Record<string, unknown>> {
    const driver = await this.ensureReady();
    const profile = this.getProfile();
    const deadline = Date.now() + options.timeoutSec * 1000;
    const actions: string[] = [];
    while (Date.now() < deadline) {
      await dismissOverlays(driver, profile);
      const snapshot = await driver.snapshot();
      if (options.autoApprove) {
        for (const targetId of ["approve", "continue", "letSparkTest"] as const) {
          const target = profile.targets[targetId];
          if (!target) {
            continue;
          }
          const match = matchTarget(targetId, target, snapshot.elements);
          if (match.hit) {
            await driver.clickElement(match.hit.element.id);
            actions.push(targetId);
            await driver.wait(400);
          }
        }
      }
      const stop = profile.targets.stopAgent
        ? matchTarget("stopAgent", profile.targets.stopAgent, snapshot.elements)
        : undefined;
      const send = profile.targets.send ? matchTarget("send", profile.targets.send, snapshot.elements) : undefined;
      if (!stop?.matched && send?.matched) {
        return { idle: true, actions };
      }
      await sleep(750);
    }
    return { idle: false, timedOut: true, actions };
  }
}

async function typeInto(driver: DomDriver, profile: SelectorProfile, targetId: string, text: string): Promise<void> {
  const target = profile.targets[targetId];
  if (!target) {
    throw new Error(`Unknown target ${targetId}`);
  }
  const snapshot = await driver.snapshot();
  const match = matchTarget(targetId, target, snapshot.elements);
  if (!match.hit) {
    throw new Error(`Could not find ${targetId}`);
  }
  await driver.fillElement(match.hit.element.id, text, { clear: true });
}

export async function collectAssetFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectAssetFiles(full)));
    } else {
      files.push(full);
    }
  }
  return files;
}

export function assertCreditBudget(burned: number, budget?: number): void {
  if (budget === undefined) {
    return;
  }
  if (burned > budget) {
    throw new CreditBudgetError(`Credit budget exceeded: burned ${burned} of ${budget}.`, { burned, budget });
  }
}
