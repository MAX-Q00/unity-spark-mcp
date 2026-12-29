import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "../src/config.js";
import { FakeDomDriver, defaultSparkElements } from "../src/dom/fake-driver.js";
import { TOOL_ANNOTATIONS } from "../src/mcp/annotations.js";
import { SPARK_ERROR_CODES, classifyError } from "../src/mcp/error-codes.js";
import { PROMPT_DEFINITIONS } from "../src/mcp/prompts.js";
import { RESOURCE_URIS } from "../src/mcp/resources.js";
import { createMcpServer } from "../src/mcp/server.js";
import { MCP_TOOL_NAMES, invokeTool } from "../src/mcp/tools.js";
import { loadDefaultProfile } from "../src/selectors/loader.js";
import { SparkError, SelectorMissError, BrowserConnectionError } from "../src/errors.js";
import { buildSparkApiExpression, callSparkApi, isSparkApiReadAllowed } from "../src/spark/api.js";
import { SparkRuntime } from "../src/spark/runtime.js";

type Handler = (...args: unknown[]) => unknown;

const SCRIPT_SOURCE = "-- PlayerHealth\nlocal PlayerHealth = {}\nPlayerHealth.maxHp = 100\nfunction PlayerHealth.update() end\nreturn PlayerHealth";

function sparkApi(): Record<string, Record<string, Handler>> {
  return {
    app: { getAppState: () => ({ appState: "EditingDraft", isPlaying: false, timeScale: 1 }) },
    build: { info: () => ({ engine: "1-test", client: "test", draftVersion: 1 }) },
    time: { getTimeScale: () => 1 },
    script: {
      list: () => [
        { guid: "g-ph", name: "PlayerHealth", isFolder: false, isFaulty: false },
        { guid: "g-qa", name: "EditorQA", isFolder: false, isFaulty: false },
      ],
      get: (guid: unknown) => (guid === "g-ph" ? SCRIPT_SOURCE : "-- qa"),
      outline: () => ({ totalLines: 5, items: [{ kind: "function", name: "update", line: 4 }] }),
      search: (q: unknown) => Object.assign([{ script: "PlayerHealth", guid: "g-ph", line: 3, text: `PlayerHealth.maxHp = 100 -- ${String(q)}` }], { totalMatches: 1 }),
    },
    savedCheck: { getAll: () => JSON.stringify([{ name: "Loot beam tint", protects: "Loot tints", spec: { name: "x", steps: [{}, {}] }, savedAt: 1, sceneId: "s" }]) },
    saveData: {
      getSaveDataEntries: () => [
        { kind: "kv", key: "nvs_best_score", value: "10", sizeBytes: 2 },
        { kind: "kv", key: "vb_qa_report", value: "x", sizeBytes: 1 },
      ],
    },
    observe: {
      console: () => [
        { message: "boom", level: "error", source: "engine", count: 3 },
        { message: "careful", level: "warning", source: "script", count: 1 },
      ],
      errors: () => [],
    },
    gameObject: {
      getSceneObjectsSummary: () => ({ total: 2, shown: 2, objects: [{ instanceId: "empty:1", name: "Player", types: ["PlayerHealth"], childCount: 0 }] }),
      getHierarchyChildren: (parent: unknown) => [{ instanceId: "empty:2", parentInstanceId: parent, name: "Child", childCount: 0, componentTypeNames: [] }],
      searchHierarchy: (q: unknown) => [{ instanceId: "empty:1", name: String(q), childCount: 0, componentTypeNames: ["PlayerHealth"] }],
      get: () => ({ name: "Player", active: true, tag: "Untagged", layer: "Default" }),
    },
    component: {
      list: () => [{ ref: "c-1", type: "PlayerHealth", enabled: true, scriptId: "g-ph" }],
      get: () => ({ maxHp: 100, enabled: true }),
    },
    asset: {
      children: (folder: unknown) => (folder ? [{ guid: "a-2", name: "PlayerHealth", type: "SparkScript", isFolder: false }] : [{ guid: "a-1", name: "My Logic", type: "Folder", isFolder: true, childCount: 65 }]),
      searchLibrary: (q: unknown) => [{ assetGuid: "a-2", name: String(q), type: "SparkScript", isFolder: false }],
    },
    changeHistory: {
      list: () => ({ enabled: true, head: 10, hasMore: false, entries: [{ position: 10, timestampMs: 1798457450400, actor: { kind: "agent" }, stepLabel: "Edit Script" }] }),
      listMarkers: () => ({ enabled: true, markers: [{ id: "m1", kind: "auto", name: null, position: 4, createdAtMs: 1798301720489 }] }),
    },
    draft: {
      publishState: () => ({ hasPublished: false, unityPlay: { hasPublished: true, changesNotLive: true } }),
      publishActiveJobs: () => [],
    },
    gameplay: { validateDraft: () => ({ valid: true, errors: [], checked: [] }) },
  };
}

class ApiFakeDriver extends FakeDomDriver {
  calls: string[] = [];
  apiAvailable = true;
  api = sparkApi();
  fileInputs = 1;

  override async evaluate<T>(fn: string): Promise<T> {
    if (fn.includes("input[type='file']")) {
      return this.fileInputs as T;
    }
    const match = fn.match(/const req = (\{.*?\});\n/s);
    if (!match) {
      return undefined as T;
    }
    const req = JSON.parse(match[1]!) as { namespace: string; method: string; args: unknown[] };
    this.calls.push(`${req.namespace}.${req.method}`);
    if (!this.apiAvailable) {
      return { ok: false, code: "SPARK_API_UNAVAILABLE", message: "window.spark is not present on this page." } as T;
    }
    const handler = this.api[req.namespace]?.[req.method];
    if (!handler) {
      return { ok: false, code: "SPARK_API_UNAVAILABLE", message: "missing" } as T;
    }
    try {
      const value = await handler(...req.args);
      return { ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) } as T;
    } catch (e) {
      return { ok: false, code: "SPARK_API_ERROR", message: String(e) } as T;
    }
  }
}

async function setup(driver = new ApiFakeDriver({ url: "https://spark.unity.com/editor/?draftId=d1" })) {
  const dir = await mkdtemp(join(tmpdir(), "spark-mcp-api-"));
  const runtime = new SparkRuntime({
    config: loadRuntimeConfig({ stateDir: dir, recordingDir: join(dir, "rec"), procedureLogPath: join(dir, "p.md") }),
    driver,
    profile: loadDefaultProfile(),
  });
  const server = createMcpServer(runtime);
  const client = new Client({ name: "t", version: "0" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(st), client.connect(ct)]);
  return { client, runtime, driver };
}

function textOf(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  return content.find((c) => c.type === "text")?.text ?? "";
}

describe("Spark API bridge allowlist", () => {
  it("allows only verified read-only calls", () => {
    expect(isSparkApiReadAllowed("script", "get")).toBe(true);
    expect(isSparkApiReadAllowed("script", "update")).toBe(false);
    expect(isSparkApiReadAllowed("changeHistory", "restore")).toBe(false);
    expect(isSparkApiReadAllowed("saveData", "deleteSaveDataEntry")).toBe(false);
    expect(isSparkApiReadAllowed("saveData", "clearSaveData")).toBe(false);
    expect(isSparkApiReadAllowed("draft", "publishEnqueue")).toBe(false);
    expect(isSparkApiReadAllowed("input", "keyPress")).toBe(false);
    expect(isSparkApiReadAllowed("app", "enterPlayMode")).toBe(false);
  });

  it("rejects non-allowlisted calls before touching the page", async () => {
    const driver = new ApiFakeDriver();
    await expect(callSparkApi(driver, "changeHistory", "restore", [1])).rejects.toMatchObject({ code: "SPARK_API_BLOCKED" });
    expect(driver.calls).toHaveLength(0);
    expect(() => buildSparkApiExpression("changeHistory", "restore", [1])).not.toThrow();
    expect(() => buildSparkApiExpression("a.b", "get")).toThrow(/Invalid/);
  });
});

describe("read-only window.spark tools", () => {
  it("reads app state with timeScale and build", async () => {
    const { client } = await setup();
    const data = JSON.parse(textOf(await client.callTool({ name: "spark_get_app_state", arguments: {} })));
    expect(data.appState).toBe("EditingDraft");
    expect(data.timeScale).toBe(1);
    expect(data.build.engine).toBe("1-test");
  });

  it("lists, reads, outlines, and searches scripts by name or path", async () => {
    const { client } = await setup();
    const list = JSON.parse(textOf(await client.callTool({ name: "spark_list_scripts", arguments: { filter: "player" } })));
    expect(list.scripts.map((s: { name: string }) => s.name)).toEqual(["PlayerHealth"]);
    const script = JSON.parse(textOf(await client.callTool({ name: "spark_get_script", arguments: { name: "Assets/Scripts/PlayerHealth.luau", outline: true, startLine: 3, endLine: 3 } })));
    expect(script.source).toBe("PlayerHealth.maxHp = 100");
    expect(script.totalLines).toBe(5);
    expect(script.outline.items[0].name).toBe("update");
    const search = JSON.parse(textOf(await client.callTool({ name: "spark_search_scripts", arguments: { query: "maxHp" } })));
    expect(search.totalMatches).toBe(1);
    expect(search.matches[0].line).toBe(3);
  });

  it("returns NOT_FOUND for an unknown script", async () => {
    const { client } = await setup();
    const result = await client.callTool({ name: "spark_get_script", arguments: { name: "Nope" } });
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result)).error.code).toBe("NOT_FOUND");
  });

  it("reads hierarchy roots, children, and search", async () => {
    const { client } = await setup();
    const roots = JSON.parse(textOf(await client.callTool({ name: "spark_get_hierarchy", arguments: {} })));
    expect(roots.roots[0].name).toBe("Player");
    const kids = JSON.parse(textOf(await client.callTool({ name: "spark_get_hierarchy", arguments: { parentId: "empty:1" } })));
    expect(kids.objects[0].name).toBe("Child");
    const found = JSON.parse(textOf(await client.callTool({ name: "spark_get_hierarchy", arguments: { query: "Player" } })));
    expect(found.count).toBe(1);
  });

  it("inspects an object and a component's properties", async () => {
    const { client } = await setup();
    const data = JSON.parse(textOf(await client.callTool({ name: "spark_inspect_object", arguments: { name: "Player", component: "PlayerHealth" } })));
    expect(data.instanceId).toBe("empty:1");
    expect(data.component.properties.maxHp).toBe(100);
    const bad = await client.callTool({ name: "spark_inspect_object", arguments: {} });
    expect(JSON.parse(textOf(bad)).error.code).toBe("INVALID_ARGUMENT");
  });

  it("lists and searches the asset library", async () => {
    const { client } = await setup();
    const roots = JSON.parse(textOf(await client.callTool({ name: "spark_list_library", arguments: {} })));
    expect(roots.assets[0].name).toBe("My Logic");
    const kids = JSON.parse(textOf(await client.callTool({ name: "spark_list_library", arguments: { folderGuid: "a-1" } })));
    expect(kids.assets[0].type).toBe("SparkScript");
    const search = JSON.parse(textOf(await client.callTool({ name: "spark_list_library", arguments: { query: "PlayerHealth" } })));
    expect(search.assets[0].guid).toBe("a-2");
  });

  it("lists saved checks, parsing the JSON string Spark returns", async () => {
    const { client } = await setup();
    const data = JSON.parse(textOf(await client.callTool({ name: "spark_list_checks", arguments: {} })));
    expect(data.count).toBe(1);
    expect(data.checks[0].stepCount).toBe(2);
    expect(data.checks[0].spec).toBeUndefined();
  });

  it("validates the draft and counts script errors", async () => {
    const { client } = await setup();
    const data = JSON.parse(textOf(await client.callTool({ name: "spark_validate_draft", arguments: {} })));
    expect(data.validation.valid).toBe(true);
    expect(data.scriptErrorCount).toBe(0);
  });

  it("lists save data with prefix filter and never calls delete", async () => {
    const { client, driver } = await setup();
    const data = JSON.parse(textOf(await client.callTool({ name: "spark_list_save_data", arguments: { prefix: "vb_qa" } })));
    expect(data.count).toBe(1);
    expect(data.totalCount).toBe(2);
    expect(driver.calls.some((c) => /delete|clear/i.test(c))).toBe(false);
  });

  it("reads publish state, checkpoints, and console without clicking", async () => {
    const { client, driver } = await setup();
    const pub = JSON.parse(textOf(await client.callTool({ name: "spark_get_publish_state", arguments: {} })));
    expect(pub.unityPlay.changesNotLive).toBe(true);
    const cp = JSON.parse(textOf(await client.callTool({ name: "spark_list_checkpoints", arguments: { limit: 5 } })));
    expect(cp.entries[0].stepLabel).toBe("Edit Script");
    expect(cp.markerCount).toBe(1);
    const con = JSON.parse(textOf(await client.callTool({ name: "spark_get_spark_console", arguments: { level: "error" } })));
    expect(con.errorCount).toBe(3);
    expect(con.entries).toHaveLength(1);
    expect(driver.clicks).toHaveLength(0);
    expect(driver.keys).toHaveLength(0);
  });

  it("reports SPARK_API_UNAVAILABLE when window.spark is missing or the driver cannot evaluate", async () => {
    const driver = new ApiFakeDriver();
    driver.apiAvailable = false;
    const { client } = await setup(driver);
    const result = await client.callTool({ name: "spark_list_scripts", arguments: {} });
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result)).error.code).toBe("SPARK_API_UNAVAILABLE");

    const plain = new FakeDomDriver() as unknown as ApiFakeDriver;
    const second = await setup(plain);
    const r2 = await second.client.callTool({ name: "spark_get_publish_state", arguments: {} });
    expect(JSON.parse(textOf(r2)).error.code).toBe("SPARK_API_UNAVAILABLE");
  });

  it("reads agent controls and pending approvals from the DOM without clicking", async () => {
    const elements = [
      ...defaultSparkElements(),
      { id: "pt", tag: "button", role: "button", name: "Playtest mode, auto", text: "Playtest mode, auto", ariaLabel: "Playtest mode, auto", disabled: false, visible: true, inTranscript: false, box: { x: 0, y: 0, width: 10, height: 10 } },
      { id: "model", tag: "button", role: "button", name: "Model: Ultra, thinking: Balanced", text: "Model: Ultra, thinking: Balanced", ariaLabel: "Model: Ultra, thinking: Balanced", disabled: false, visible: true, inTranscript: false, box: { x: 0, y: 0, width: 10, height: 10 } },
      { id: "cont", tag: "button", role: "button", name: "Continue", text: "Continue", ariaLabel: "Continue", disabled: false, visible: true, inTranscript: false, box: { x: 0, y: 0, width: 10, height: 10 } },
    ];
    const driver = new ApiFakeDriver({ elements });
    const { client } = await setup(driver);
    const data = JSON.parse(textOf(await client.callTool({ name: "spark_get_agent_controls", arguments: {} })));
    expect(data.controls.playtestMode).toBe("Playtest mode, auto");
    expect(data.controls.model).toBe("Model: Ultra, thinking: Balanced");
    expect(data.pendingApprovals.map((p: { label: string }) => p.label)).toContain("Continue");
    expect(data.pendingApprovals.map((p: { label: string }) => p.label)).not.toContain("Approve");
    expect(data.composerFileInputs).toBe(1);
    expect(driver.clicks).toHaveLength(0);
  });
});

describe("playtest canvas-input guard", () => {
  it("refuses live mode and inputs unless allowCanvasInput is true", async () => {
    const { runtime, driver } = await setup();
    for (const args of [{ mode: "live" }, { inputs: [{ key: "w" }] }]) {
      const result = await invokeTool(runtime, "spark_playtest", args);
      expect(result.isError).toBe(true);
      expect(JSON.parse(result.content[0]!.text).error.code).toBe("CANVAS_INPUT_BLOCKED");
    }
    expect(driver.keys).toHaveLength(0);
    expect(driver.clicks).toHaveLength(0);
  });

  it("still runs auto mode by default", async () => {
    const { runtime, driver } = await setup();
    const result = await invokeTool(runtime, "spark_playtest", {});
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0]!.text).mode).toBe("auto");
    expect(driver.keys.filter((k) => !k.includes("Escape"))).toHaveLength(0);
  });
});

describe("annotations, structured errors, resources, prompts", () => {
  it("annotates every tool with title and all four hints", async () => {
    const { client } = await setup();
    const listed = await client.listTools();
    expect(listed.tools).toHaveLength(MCP_TOOL_NAMES.length);
    for (const tool of listed.tools) {
      const a = tool.annotations;
      expect(a, tool.name).toBeDefined();
      expect(typeof a?.title).toBe("string");
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
        expect(typeof a?.[hint], `${tool.name}.${hint}`).toBe("boolean");
      }
      expect(TOOL_ANNOTATIONS[tool.name as keyof typeof TOOL_ANNOTATIONS]).toBeDefined();
    }
    const byName = Object.fromEntries(listed.tools.map((t) => [t.name, t.annotations]));
    expect(byName.spark_get_script?.readOnlyHint).toBe(true);
    expect(byName.spark_clear_save_data?.destructiveHint).toBe(true);
    expect(byName.spark_publish?.openWorldHint).toBe(true);
    for (const [name, a] of Object.entries(byName)) {
      if (a?.readOnlyHint) expect(a.destructiveHint, name).toBe(false);
    }
  });

  it("maps errors to stable codes", async () => {
    expect(classifyError(new BrowserConnectionError("x"))).toBe("NOT_CONNECTED");
    expect(classifyError(new SelectorMissError("send"))).toBe("SELECTOR_NOT_FOUND");
    expect(classifyError(new SparkError("CONFIRM_REQUIRED", "x"))).toBe("CONFIRM_REQUIRED");
    expect(classifyError(new SparkError("CANVAS_INPUT_BLOCKED", "x"))).toBe("CANVAS_INPUT_BLOCKED");
    expect(classifyError(new Error("Timeout 8000ms exceeded"))).toBe("TIMEOUT");
    const { runtime } = await setup();
    const unknown = await invokeTool(runtime, "spark_nope", {});
    expect(JSON.parse(unknown.content[0]!.text).error.code).toBe("UNKNOWN_TOOL");
    const invalid = await invokeTool(runtime, "spark_get_script", {});
    expect(invalid.isError).toBe(true);
    expect(JSON.parse(invalid.content[0]!.text).error.code).toBe("INVALID_ARGUMENT");
    const refused = await invokeTool(runtime, "spark_clear_save_data", {});
    expect(JSON.parse(refused.content[0]!.text).error.code).toBe("CONFIRM_REQUIRED");
    expect(SPARK_ERROR_CODES).toContain("AGENT_BUSY");
  });

  it("lists and reads resources, including the script template", async () => {
    const { client, driver } = await setup();
    const listed = await client.listResources();
    expect(listed.resources.map((r) => r.uri).sort()).toEqual([...RESOURCE_URIS].sort());
    const templates = await client.listResourceTemplates();
    expect(templates.resourceTemplates.map((t) => t.uriTemplate)).toContain("spark://script/{name}");
    for (const uri of RESOURCE_URIS) {
      const read = await client.readResource({ uri });
      const text = (read.contents[0] as { text: string }).text;
      expect(() => JSON.parse(text), uri).not.toThrow();
      expect(JSON.parse(text).error, uri).toBeUndefined();
    }
    const script = await client.readResource({ uri: "spark://script/PlayerHealth" });
    expect(JSON.parse((script.contents[0] as { text: string }).text).source).toContain("maxHp = 100");
    expect(driver.clicks).toHaveLength(0);
  });

  it("returns a structured error inside a resource when the API is unavailable", async () => {
    const driver = new ApiFakeDriver();
    driver.apiAvailable = false;
    const { client } = await setup(driver);
    const read = await client.readResource({ uri: "spark://checks" });
    expect(JSON.parse((read.contents[0] as { text: string }).text).error.code).toBe("SPARK_API_UNAVAILABLE");
  });

  it("lists and renders workflow prompts", async () => {
    const { client } = await setup();
    const listed = await client.listPrompts();
    expect(listed.prompts.map((p) => p.name).sort()).toEqual(PROMPT_DEFINITIONS.map((p) => p.name).sort());
    const chunk = await client.getPrompt({ name: "spark_chunked_feature", arguments: { goal: "Add dash", chunk: "1/2" } });
    const text = (chunk.messages[0]!.content as { text: string }).text;
    expect(text).toContain("Chunk 1/2: Add dash");
    expect(text).toContain("Universal Unity Spark rules");
    expect(text).not.toContain("Project rules");
    const stall = await client.getPrompt({ name: "spark_playtest_no_stall", arguments: {} });
    expect((stall.messages[0]!.content as { text: string }).text).toContain("CANVAS_INPUT_BLOCKED");
  });
});

const GAME_SPECIFIC_TERMS = [
  /vault\s*break/i,
  /\b100\s*\/\s*100\s*HP\b/i,
  /\b100 HP\b/i,
  /100000/,
  /10000/,
  /auto-shoot/i,
  /god-mode/i,
  /"LV"/,
  /Lv\./,
  /LVL/,
  /1-33/,
  /lane rules/i,
];

describe("bundled prompts are game-agnostic", () => {
  it("contains no game-specific rules in any prompt text, title, description, or argument description", async () => {
    const { client } = await setup();
    const listed = await client.listPrompts();
    expect(listed.prompts).toHaveLength(5);
    for (const prompt of PROMPT_DEFINITIONS) {
      const rendered = prompt.render({});
      const meta = JSON.stringify({
        title: prompt.title,
        description: prompt.description,
        args: Object.fromEntries(Object.entries(prompt.argsSchema).map(([k, v]) => [k, (v as { description?: string }).description ?? ""])),
      });
      const listedMeta = JSON.stringify(listed.prompts.find((x) => x.name === prompt.name));
      for (const term of GAME_SPECIFIC_TERMS) {
        expect(rendered, `${prompt.name} render matches ${term}`).not.toMatch(term);
        expect(meta, `${prompt.name} metadata matches ${term}`).not.toMatch(term);
        expect(listedMeta, `${prompt.name} listed metadata matches ${term}`).not.toMatch(term);
      }
      expect(rendered).toContain("Luau");
      expect(prompt.argsSchema.projectRules, prompt.name).toBeDefined();
    }
  });

  it("appends caller projectRules verbatim to every prompt and omits the section when blank", async () => {
    const { client } = await setup();
    const rules = "Keep player max health at the authored value.\nSpell out the difficulty name in UI copy.";
    for (const prompt of PROMPT_DEFINITIONS) {
      const withRules = await client.getPrompt({ name: prompt.name, arguments: { goal: "Add dash", projectRules: rules } });
      const text = (withRules.messages[0]!.content as { text: string }).text;
      expect(text.endsWith(`Project rules (supplied by the caller):\n${rules}`), prompt.name).toBe(true);
      const blank = await client.getPrompt({ name: prompt.name, arguments: { goal: "Add dash", projectRules: "   " } });
      expect((blank.messages[0]!.content as { text: string }).text, prompt.name).not.toContain("Project rules");
    }
  });
});

describe("tool parameter descriptions", () => {
  it("describes every parameter of every tool", async () => {
    const { client } = await setup();
    const tools = (await client.listTools()).tools;
    expect(tools).toHaveLength(42);
    const missing: string[] = [];
    for (const tool of tools) {
      const props = (tool.inputSchema as { properties?: Record<string, { description?: string }> }).properties ?? {};
      for (const [name, schema] of Object.entries(props)) {
        if (!schema.description) missing.push(`${tool.name}.${name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("recommends the window.spark tool in each DOM / window.spark pair", async () => {
    const { client } = await setup();
    const byName = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t.description ?? ""]));
    for (const [preferred, fallback] of [
      ["spark_get_spark_console", "spark_get_console"],
      ["spark_get_script", "spark_read_script"],
      ["spark_list_library", "spark_list_assets"],
    ] as const) {
      expect(byName[preferred]).toMatch(/^Preferred/);
      expect(byName[preferred]).toContain(fallback);
      expect(byName[fallback]).toContain("DOM fallback");
      expect(byName[fallback]).toContain(`Prefer ${preferred}`);
    }
  });
});
