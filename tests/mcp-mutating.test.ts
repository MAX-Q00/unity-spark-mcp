import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "../src/config.js";
import { FakeDomDriver, defaultSparkElements } from "../src/dom/fake-driver.js";
import type { DomElementSnapshot } from "../src/dom/types.js";
import { createMcpServer } from "../src/mcp/server.js";
import { invokeTool } from "../src/mcp/tools.js";
import { loadDefaultProfile } from "../src/selectors/loader.js";
import { SparkRuntime } from "../src/spark/runtime.js";
import type { ApprovalCard } from "../src/spark/controls.js";

function button(id: string, label: string): DomElementSnapshot {
  return { id, tag: "button", role: "button", name: label, text: label, ariaLabel: label, disabled: false, visible: true, inTranscript: false, box: { x: 0, y: 0, width: 80, height: 24 } };
}

class MutFakeDriver extends FakeDomDriver {
  apiCalls: Array<{ ns: string; method: string; args: unknown[] }> = [];
  markedClicks: string[] = [];
  cards: ApprovalCard[] = [];
  saves: Array<{ kind: string; key: string; value: string }> = [
    { kind: "kv", key: "vb_qa_report", value: "x" },
    { kind: "kv", key: "nvs_best_score", value: "10" },
  ];
  head = 100;
  isPlaying = false;
  restored: number[] = [];
  menuOpen: string | undefined;
  menus: Record<string, Array<{ label: string; checked?: string }>> = {
    playtest: [{ label: "Auto playtest", checked: "true" }, { label: "Guided playtest", checked: "false" }, { label: "Playtest off", checked: "false" }],
    questions: [{ label: "Off", checked: "true" }, { label: "On, up to 500 credits", checked: "false" }],
    model: [{ label: "Ultra", checked: "true" }, { label: "Fast", checked: "false" }, { label: "Balanced", checked: "false" }, { label: "Deep", checked: "false" }, { label: "Quick", checked: "false" }],
  };
  settings = { playtest: "Playtest mode, auto", questions: "No questions asked: off", model: "Model: Ultra, thinking: Balanced" };

  constructor() {
    super({
      url: "https://spark.unity.com/editor/?draftId=d1",
      elements: [
        ...defaultSparkElements(),
        button("pt", "Playtest mode, auto"),
        button("nq", "No questions asked: off"),
        button("model", "Model: Ultra, thinking: Balanced"),
      ],
    });
  }

  override async clickElement(id: string): Promise<void> {
    this.clicks.push(id);
    if (id === "pt") this.menuOpen = "playtest";
    if (id === "nq") this.menuOpen = "questions";
    if (id === "model") this.menuOpen = "model";
  }

  override async press(key: string): Promise<void> {
    this.keys.push(key);
    if (key === "Escape") this.menuOpen = undefined;
  }

  override async evaluate<T>(fn: string): Promise<T> {
    if (fn.includes("data-unity-spark-mcp-approval") && fn.includes("el.click()")) {
      const id = fn.match(/approval="([^"]+)"/)![1]!;
      this.markedClicks.push(id);
      const [cardIndex] = id.replace("approval-", "").split("-").map(Number);
      this.cards.splice(cardIndex!, 1);
      return true as T;
    }
    if (fn.includes("data-unity-spark-mcp-menu") && fn.includes("el.click()")) {
      const id = fn.match(/menu="([^"]+)"/)![1]!;
      this.markedClicks.push(id);
      const item = this.menus[this.menuOpen ?? ""]?.[Number(id.replace("menu-", ""))];
      if (item && this.menuOpen) {
        if (this.menuOpen === "playtest") this.settings.playtest = `Playtest mode, ${/guided/i.test(item.label) ? "guided" : /off/i.test(item.label) ? "off" : "auto"}`;
        if (this.menuOpen === "questions") this.settings.questions = `No questions asked: ${/^off/i.test(item.label) ? "off" : "on"}`;
        if (this.menuOpen === "model") {
          const [m, th] = this.settings.model.replace("Model: ", "").split(", thinking: ");
          this.settings.model = /^(balanced|deep|quick)$/i.test(item.label) ? `Model: ${m}, thinking: ${item.label}` : `Model: ${item.label}, thinking: ${th}`;
        }
        const trigger = this.elements.find((e) => e.id === (this.menuOpen === "playtest" ? "pt" : this.menuOpen === "questions" ? "nq" : "model"));
        if (trigger) {
          const label = this.menuOpen === "playtest" ? this.settings.playtest : this.menuOpen === "questions" ? this.settings.questions : this.settings.model;
          trigger.ariaLabel = label;
          trigger.name = label;
          trigger.text = label;
        }
      }
      this.menuOpen = undefined;
      return true as T;
    }
    if (fn.includes("[role=menuitemradio]")) {
      const items = this.menuOpen ? this.menus[this.menuOpen] ?? [] : [];
      return items.map((item, i) => ({ label: item.label, role: "menuitemradio", checked: item.checked ?? null, visible: true, id: "menu-" + i })) as T;
    }
    if (fn.includes("__reactFiber$")) {
      return this.cards as T;
    }
    const match = fn.match(/const req = (\{.*?\});\n/s);
    if (!match) return undefined as T;
    const req = JSON.parse(match[1]!) as { namespace: string; method: string; args: unknown[] };
    this.apiCalls.push({ ns: req.namespace, method: req.method, args: req.args });
    const key = `${req.namespace}.${req.method}`;
    switch (key) {
      case "app.getAppState":
        return { ok: true, value: { appState: "EditingDraft", isPlaying: this.isPlaying } } as T;
      case "changeHistory.list":
        return { ok: true, value: { enabled: true, head: this.head, entries: [{ position: this.head, stepLabel: "Edit Script" }] } } as T;
      case "changeHistory.restore":
        this.restored.push(req.args[0] as number);
        this.head += 1;
        return { ok: true, value: { restored: true } } as T;
      case "saveData.getSaveDataEntries":
        return { ok: true, value: this.saves.map((s) => ({ ...s })) } as T;
      case "saveData.deleteSaveDataEntry":
        this.saves = this.saves.filter((s) => !(s.kind === req.args[0] && s.key === req.args[1]));
        return { ok: true, value: null } as T;
      default:
        return { ok: false, code: "SPARK_API_UNAVAILABLE", message: "missing " + key } as T;
    }
  }
}

async function setup(driver = new MutFakeDriver()) {
  const dir = await mkdtemp(join(tmpdir(), "spark-mcp-mut-"));
  const runtime = new SparkRuntime({
    config: loadRuntimeConfig({ stateDir: dir, recordingDir: join(dir, "rec"), procedureLogPath: join(dir, "p.md") }),
    driver,
    profile: loadDefaultProfile(),
  });
  return { runtime, driver };
}

async function call(runtime: SparkRuntime, name: string, args: Record<string, unknown> = {}) {
  const result = await invokeTool(runtime, name, args);
  return { isError: result.isError === true, body: JSON.parse(result.content[0]!.text) };
}

function card(index: number, functionId: string | undefined, title: string): ApprovalCard {
  return {
    index,
    text: `Allow ${title}? Deny Allow once Always allow`,
    title,
    functionId,
    args: { path: "Assets/x" },
    buttons: ["Deny", "Allow once", "Always allow"],
    buttonIds: { Deny: `approval-${index}-0`, "Allow once": `approval-${index}-1`, "Always allow": `approval-${index}-2` },
  };
}

describe("spark_approve_action", () => {
  it("requires allowFunctions for allow_once", async () => {
    const { runtime, driver } = await setup();
    driver.cards = [card(0, "spark.asset.import", "import an asset")];
    const r = await call(runtime, "spark_approve_action", {});
    expect(r.body.error.code).toBe("INVALID_ARGUMENT");
    expect(driver.markedClicks).toHaveLength(0);
  });

  it("refuses to approve a card that is not allowlisted", async () => {
    const { runtime, driver } = await setup();
    driver.cards = [card(0, "spark.script.update", "edit a script")];
    const r = await call(runtime, "spark_approve_action", { allowFunctions: ["spark.asset.import"] });
    expect(r.body.error.code).toBe("APPROVAL_NOT_ALLOWED");
    expect(driver.markedClicks).toHaveLength(0);
  });

  it("approves an allowlisted card with Allow once and never Always allow", async () => {
    const { runtime, driver } = await setup();
    driver.cards = [card(0, "spark.asset.import", "import an asset")];
    const r = await call(runtime, "spark_approve_action", { allowFunctions: ["spark.asset.import"] });
    expect(r.isError).toBe(false);
    expect(r.body.clicked).toBe("Allow once");
    expect(driver.markedClicks).toEqual(["approval-0-1"]);
    expect(r.body.pendingAfter).toBe(0);
  });

  it("never approves delete-type cards even if allowlisted", async () => {
    const { runtime, driver } = await setup();
    driver.cards = [card(0, "spark.asset.delete", "delete an asset")];
    const r = await call(runtime, "spark_approve_action", { allowFunctions: ["spark.asset.delete"] });
    expect(r.body.error.code).toBe("APPROVAL_NOT_ALLOWED");
    expect(driver.markedClicks).toHaveLength(0);
  });

  it("denies a pending card", async () => {
    const { runtime, driver } = await setup();
    driver.cards = [card(0, "spark.asset.delete", "delete an asset")];
    const r = await call(runtime, "spark_approve_action", { action: "deny" });
    expect(r.body.clicked).toBe("Deny");
    expect(driver.markedClicks).toEqual(["approval-0-0"]);
  });

  it("dryRun reports without clicking, and reports when nothing is pending", async () => {
    const { runtime, driver } = await setup();
    driver.cards = [card(0, "spark.asset.import", "import an asset")];
    const dry = await call(runtime, "spark_approve_action", { allowFunctions: ["import an asset"], dryRun: true });
    expect(dry.body.wouldClick).toBe("Allow once");
    expect(driver.markedClicks).toHaveLength(0);
    driver.cards = [];
    const none = await call(runtime, "spark_approve_action", { action: "deny" });
    expect(none.body.pending).toBe(0);
  });

  it("rejects always action", async () => {
    const { runtime } = await setup();
    const r = await call(runtime, "spark_approve_action", { action: "always", allowFunctions: ["x"] });
    expect(r.body.error.code).toBe("INVALID_ARGUMENT");
  });
});

describe("spark_restore_checkpoint", () => {
  it("requires confirm and does not call restore", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_restore_checkpoint", { position: 90 });
    expect(r.body.error.code).toBe("CONFIRM_REQUIRED");
    expect(driver.restored).toHaveLength(0);
  });

  it("restores with confirm and reports head before/after", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_restore_checkpoint", { position: 90, confirm: true });
    expect(r.isError).toBe(false);
    expect(driver.restored).toEqual([90]);
    expect(r.body.headBefore).toBe(100);
    expect(r.body.headAfter).toBe(101);
  });

  it("refuses positions beyond head, bad positions, and Play mode", async () => {
    const { runtime, driver } = await setup();
    expect((await call(runtime, "spark_restore_checkpoint", { position: 500, confirm: true })).body.error.code).toBe("NOT_FOUND");
    expect((await call(runtime, "spark_restore_checkpoint", { position: -1, confirm: true })).body.error.code).toBe("INVALID_ARGUMENT");
    driver.isPlaying = true;
    expect((await call(runtime, "spark_restore_checkpoint", { position: 90, confirm: true })).body.error.code).toBe("INVALID_ARGUMENT");
    expect(driver.restored).toHaveLength(0);
  });
});

describe("spark_delete_save_entry", () => {
  const deletes = (d: MutFakeDriver) => d.apiCalls.filter((c) => c.method === "deleteSaveDataEntry");

  it("requires confirm, allowKeys, and a non-blank key", async () => {
    const { runtime, driver } = await setup();
    expect((await call(runtime, "spark_delete_save_entry", { key: "vb_qa_report", allowKeys: ["vb_qa_report"] })).body.error.code).toBe("CONFIRM_REQUIRED");
    expect((await call(runtime, "spark_delete_save_entry", { key: "vb_qa_report", confirm: true })).body.error.code).toBe("INVALID_ARGUMENT");
    expect((await call(runtime, "spark_delete_save_entry", { key: "  ", confirm: true, allowKeys: ["  "] })).body.error.code).toBe("INVALID_ARGUMENT");
    expect(deletes(driver)).toHaveLength(0);
  });

  it("deletes exactly one allowlisted test key", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_delete_save_entry", { key: "vb_qa_report", confirm: true, allowKeys: ["vb_qa_report"] });
    expect(r.body.deleted).toBe(true);
    expect(deletes(driver)).toEqual([{ ns: "saveData", method: "deleteSaveDataEntry", args: ["kv", "vb_qa_report"] }]);
    expect(driver.saves.map((s) => s.key)).toEqual(["nvs_best_score"]);
  });

  it("protects authored keys unless allowProtected is true", async () => {
    const { runtime, driver } = await setup();
    const refused = await call(runtime, "spark_delete_save_entry", { key: "nvs_best_score", confirm: true, allowKeys: ["nvs_best_score"] });
    expect(refused.body.error.code).toBe("CONFIRM_REQUIRED");
    expect(deletes(driver)).toHaveLength(0);
    const ok = await call(runtime, "spark_delete_save_entry", { key: "nvs_best_score", confirm: true, allowKeys: ["nvs_best_score"], allowProtected: true });
    expect(ok.body.deleted).toBe(true);
  });

  it("returns NOT_FOUND for a missing key", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_delete_save_entry", { key: "vb_qa_missing", confirm: true, allowKeys: ["vb_qa_missing"] });
    expect(r.body.error.code).toBe("NOT_FOUND");
    expect(deletes(driver)).toHaveLength(0);
  });
});

describe("spark_set_agent_mode", () => {
  it("switches playtest mode through the composer menu", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_set_agent_mode", { playtestMode: "guided" });
    expect(r.isError).toBe(false);
    expect(r.body.results.playtestMode.changed).toBe(true);
    expect(driver.settings.playtest).toBe("Playtest mode, guided");
    expect(driver.clicks).toContain("pt");
  });

  it("reports already selected without clicking an option", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_set_agent_mode", { playtestMode: "auto" });
    expect(r.body.results.playtestMode.changed).toBe(false);
    expect(driver.markedClicks).toHaveLength(0);
  });

  it("sets no questions asked and thinking", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_set_agent_mode", { noQuestionsAsked: "on", thinking: "deep" });
    expect(r.isError).toBe(false);
    expect(driver.settings.questions).toBe("No questions asked: on");
    expect(driver.settings.model).toBe("Model: Ultra, thinking: Deep");
  });

  it("dryRun lists options and closes the menu without selecting", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_set_agent_mode", { model: "Fast", dryRun: true });
    expect(r.body.results.model.wouldSelect).toBe("Fast");
    expect(driver.markedClicks).toHaveLength(0);
    expect(driver.keys).toContain("Escape");
    expect(driver.settings.model).toBe("Model: Ultra, thinking: Balanced");
  });

  it("returns SELECTOR_NOT_FOUND for an unknown option and closes the menu", async () => {
    const { runtime, driver } = await setup();
    const r = await call(runtime, "spark_set_agent_mode", { model: "Nonexistent" });
    expect(r.body.error.code).toBe("SELECTOR_NOT_FOUND");
    expect(driver.keys).toContain("Escape");
  });

  it("requires at least one setting and does not expose the no-op agentMode parameter", async () => {
    const { runtime, driver } = await setup();
    expect((await call(runtime, "spark_set_agent_mode", {})).body.error.code).toBe("INVALID_ARGUMENT");
    expect(driver.clicks.filter((c) => c !== "send")).toHaveLength(0);
    const server = createMcpServer(runtime);
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const tool = (await client.listTools()).tools.find((t) => t.name === "spark_set_agent_mode");
    const props = (tool?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    expect(Object.keys(props).sort()).toEqual(["dryRun", "model", "noQuestionsAsked", "playtestMode", "thinking"]);
    // A stray agentMode argument is stripped and changes nothing.
    const stray = await call(runtime, "spark_set_agent_mode", { agentMode: "plan" });
    expect(stray.body.error.code).toBe("INVALID_ARGUMENT");
  });

  it("never sends canvas key input", async () => {
    const { runtime, driver } = await setup();
    await call(runtime, "spark_set_agent_mode", { playtestMode: "off" });
    expect(driver.keys.filter((k) => k !== "Escape")).toHaveLength(0);
  });
});

describe("mutating tool annotations", () => {
  it("marks the new mutating tools as not read-only, with destructive hints where applicable", async () => {
    const { runtime } = await setup();
    const server = createMcpServer(runtime);
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const tools = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t.annotations]));
    expect(Object.keys(tools)).toHaveLength(39);
    for (const name of ["spark_approve_action", "spark_restore_checkpoint", "spark_delete_save_entry", "spark_set_agent_mode"]) {
      expect(tools[name]?.readOnlyHint, name).toBe(false);
    }
    expect(tools.spark_restore_checkpoint?.destructiveHint).toBe(true);
    expect(tools.spark_delete_save_entry?.destructiveHint).toBe(true);
    expect(tools.spark_approve_action?.destructiveHint).toBe(true);
  });
});
