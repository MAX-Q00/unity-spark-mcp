import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "../src/config.js";
import { FakeDomDriver, defaultSparkElements } from "../src/dom/fake-driver.js";
import type { DomElementSnapshot } from "../src/dom/types.js";
import { invokeTool } from "../src/mcp/tools.js";
import { loadDefaultProfile } from "../src/selectors/loader.js";
import { matchTarget } from "../src/selectors/matcher.js";
import { detectSparkBanners } from "../src/spark/clear-save.js";
import { SparkRuntime } from "../src/spark/runtime.js";

function el(partial: Partial<DomElementSnapshot> & { id: string; text: string }): DomElementSnapshot {
  return {
    tag: "button",
    role: "button",
    name: partial.text,
    ariaLabel: partial.text,
    disabled: false,
    visible: true,
    inTranscript: false,
    box: { x: 10, y: 10, width: 80, height: 28 },
    ...partial,
  };
}

/** Fake Spark editor with the Unity Spark logo menu and the Clear game save data flow. */
class SaveDataDriver extends FakeDomDriver {
  playing: boolean;
  menuOpen = false;
  dialogOpen = false;
  cleared = false;

  constructor(options: { playing?: boolean; itemDisabled?: boolean } = {}) {
    super({ elements: defaultSparkElements().filter((element) => element.id !== "play") });
    this.playing = options.playing ?? false;
    this.itemDisabled = options.itemDisabled ?? false;
    this.elements.push(
      el({ id: "spark-logo", text: "Unity Spark", box: { x: 8, y: 8, width: 32, height: 32 } }),
      // Chat text that mentions clearing save data, plus a transcript "Clear" button lookalike.
      el({
        id: "chat-clear",
        text: "Clear",
        inTranscript: true,
        box: { x: 40, y: 300, width: 60, height: 28 },
      }),
    );
    this.sync();
  }

  itemDisabled: boolean;

  private sync(): void {
    this.elements = this.elements.filter(
      (element) => !["play", "stop-play", "menu-clear-save", "dialog-clear", "dialog-cancel"].includes(element.id),
    );
    if (this.playing) {
      this.elements.push(el({ id: "stop-play", text: "Stop", box: { x: 720, y: 16, width: 64, height: 32 } }));
    } else {
      this.elements.push(el({ id: "play", text: "Play", box: { x: 720, y: 16, width: 64, height: 32 } }));
    }
    if (this.menuOpen) {
      this.elements.push(
        el({
          id: "menu-clear-save",
          text: "Clear game save data",
          role: "menuitem",
          tag: "div",
          disabled: this.itemDisabled || this.playing,
          box: { x: 8, y: 48, width: 200, height: 32 },
        }),
      );
    }
    if (this.dialogOpen) {
      this.elements.push(
        el({ id: "dialog-cancel", text: "Cancel", box: { x: 600, y: 400, width: 80, height: 32 } }),
        el({ id: "dialog-clear", text: "Clear", box: { x: 700, y: 400, width: 80, height: 32 } }),
      );
    }
  }

  override async clickElement(id: string): Promise<void> {
    await super.clickElement(id);
    if (id === "stop-play") this.playing = false;
    if (id === "spark-logo") this.menuOpen = true;
    if (id === "menu-clear-save") {
      this.menuOpen = false;
      this.dialogOpen = true;
    }
    if (id === "dialog-clear") {
      this.dialogOpen = false;
      this.cleared = true;
    }
    this.sync();
  }

  override async press(key: string): Promise<void> {
    await super.press(key);
    if (key === "Escape") {
      this.menuOpen = false;
      this.dialogOpen = false;
      this.sync();
    }
  }
}

async function runtimeFor(driver: FakeDomDriver): Promise<SparkRuntime> {
  const dir = await mkdtemp(join(tmpdir(), "spark-clear-"));
  return new SparkRuntime({
    config: loadRuntimeConfig({
      stateDir: dir,
      recordingDir: join(dir, "recordings"),
      procedureLogPath: join(dir, "procedure_log.md"),
    }),
    driver,
    profile: loadDefaultProfile(),
  });
}

describe("spark_clear_save_data", () => {
  it("refuses without confirm: true and performs no clicks", async () => {
    const driver = new SaveDataDriver();
    const runtime = await runtimeFor(driver);
    await expect(runtime.clearSaveData({})).rejects.toThrow(/confirm: true/);
    await expect(runtime.clearSaveData({ confirm: false, stopIfPlaying: true })).rejects.toThrow(/irreversible/);
    const viaTool = await invokeTool(runtime, "spark_clear_save_data", {});
    expect(viaTool.isError).toBe(true);
    expect(driver.clicks).toEqual([]);
    expect(driver.cleared).toBe(false);
  });

  it("returns an error while the game is in Play mode when stopIfPlaying is false", async () => {
    const driver = new SaveDataDriver({ playing: true });
    const runtime = await runtimeFor(driver);
    await expect(runtime.clearSaveData({ confirm: true })).rejects.toThrow(/Play mode.*Stop the game first/);
    expect(driver.clicks).toEqual([]);
    expect(driver.cleared).toBe(false);
  });

  it("clicks the logo, the menu item, then Clear on the happy path", async () => {
    const driver = new SaveDataDriver();
    const runtime = await runtimeFor(driver);
    const result = await runtime.clearSaveData({ confirm: true });
    expect(result.cleared).toBe(true);
    expect(result.stoppedPlay).toBe(false);
    expect(driver.clicks).toEqual(["spark-logo", "menu-clear-save", "dialog-clear"]);
    expect(result.clicked).toEqual(["sparkMenu", "clearSaveData", "clearSaveConfirm"]);
    expect(driver.cleared).toBe(true);
    expect(driver.clicks).not.toContain("chat-clear");
  });

  it("stops Play mode first when stopIfPlaying is true", async () => {
    const driver = new SaveDataDriver({ playing: true });
    const runtime = await runtimeFor(driver);
    const result = (await invokeTool(runtime, "spark_clear_save_data", { confirm: true, stopIfPlaying: true }));
    expect(result.isError).not.toBe(true);
    expect(driver.clicks).toEqual(["stop-play", "spark-logo", "menu-clear-save", "dialog-clear"]);
    expect(driver.cleared).toBe(true);
    expect(driver.playing).toBe(false);
  });

  it("does not clear when the menu item is disabled", async () => {
    const driver = new SaveDataDriver({ itemDisabled: true });
    const runtime = await runtimeFor(driver);
    await expect(runtime.clearSaveData({ confirm: true })).rejects.toThrow(/disabled/);
    expect(driver.clicks).toEqual(["spark-logo"]);
    expect(driver.cleared).toBe(false);
  });

  it("never lets safe auto-approve or dismiss selectors match the clear-save controls", () => {
    const profile = loadDefaultProfile();
    const controls = [
      el({ id: "dialog-clear", text: "Clear" }),
      el({ id: "menu-clear-save", text: "Clear game save data", role: "menuitem", tag: "div" }),
    ];
    for (const targetId of ["approve", "continue", "letSparkTest", "dismiss"]) {
      for (const control of controls) {
        expect(matchTarget(targetId, profile.targets[targetId]!, [control]).matched).toBe(false);
      }
    }
    // Transcript lookalikes never match the confirmation target.
    expect(
      matchTarget("clearSaveConfirm", profile.targets.clearSaveConfirm!, [el({ id: "chat-clear", text: "Clear", inTranscript: true })])
        .matched,
    ).toBe(false);
    expect(
      matchTarget("clearSaveConfirm", profile.targets.clearSaveConfirm!, [el({ id: "x", text: "Clear all console output" })]).matched,
    ).toBe(false);
  });
});

describe("spark_status banner detection", () => {
  it("reports offline and atCapacity as false by default and keeps the existing shape", async () => {
    const runtime = await runtimeFor(new FakeDomDriver());
    const status = await runtime.status();
    expect(status.offline).toBe(false);
    expect(status.atCapacity).toBe(false);
    for (const key of ["connected", "url", "ids", "busy", "idle", "credits", "consoleErrorCount", "recorder"]) {
      expect(status).toHaveProperty(key);
    }
  });

  it("detects the You're offline banner", async () => {
    const driver = new FakeDomDriver({
      bodyText: "Unity Spark 0.2.0\nYou\u2019re offline\nChanges you make won't be saved while you're offline.",
    });
    const status = await (await runtimeFor(driver)).status();
    expect(status.offline).toBe(true);
    expect(status.atCapacity).toBe(false);
  });

  it("detects the at-capacity notice", async () => {
    const driver = new FakeDomDriver({
      bodyText:
        "Unity Spark is at capacity right now, so new drafts are paused. You can still open your existing drafts. Try again in a few minutes.",
    });
    const status = await (await runtimeFor(driver)).status();
    expect(status.atCapacity).toBe(true);
    expect(status.offline).toBe(false);
  });

  it("does not treat You're back online as offline", () => {
    expect(detectSparkBanners({ bodyText: "You're back online", elements: [] })).toEqual({ offline: false, atCapacity: false });
    expect(
      detectSparkBanners({ bodyText: "", elements: [el({ id: "b", text: "Unity Spark is at capacity right now." })] }).atCapacity,
    ).toBe(true);
  });
});
