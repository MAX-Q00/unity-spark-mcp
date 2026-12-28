import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "../src/config.js";
import { FakeDomDriver } from "../src/dom/fake-driver.js";
import type { DomElementSnapshot } from "../src/dom/types.js";
import { createMcpServer } from "../src/mcp/server.js";
import { MCP_TOOL_NAMES } from "../src/mcp/tools.js";
import { loadDefaultProfile } from "../src/selectors/loader.js";
import { matchTarget } from "../src/selectors/matcher.js";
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

/** Fake Spark page with a Publish dialog, Project window, script editor, and Menu export action. */
class SparkProjectDriver extends FakeDomDriver {
  dialogOpen = false;
  published = false;
  rightsChecked = false;
  visibility = "public";
  touch = true;
  menuOpen = false;
  projectOpen = false;
  scriptOpen = false;
  confirmClicks = 0;

  constructor() {
    super();
    this.elements.push(
      el({ id: "publish", text: "Publish", box: { x: 1829, y: 10, width: 79, height: 28 } }),
      el({ id: "menu", text: "", ariaLabel: "Menu", name: "Menu", box: { x: 12, y: 10, width: 28, height: 28 } }),
      el({ id: "project-tab", text: "PROJECT", role: "tab", tag: "div", ariaLabel: undefined, name: "PROJECT" }),
    );
  }

  override async clickElement(id: string): Promise<void> {
    await super.clickElement(id);
    if (id === "publish") this.dialogOpen = true;
    if (id === "project-tab") this.projectOpen = true;
    if (id === "menu") this.menuOpen = true;
    if (id === "dlg-rights") this.rightsChecked = !this.rightsChecked;
    if (id === "dlg-unlisted") this.visibility = "unlisted";
    if (id === "dlg-public") this.visibility = "public";
    if (id === "dlg-touch") this.touch = !this.touch;
    if (id === "dlg-confirm") {
      this.confirmClicks += 1;
      if (this.rightsChecked) this.published = true;
    }
    if (id === "dlg-close") this.dialogOpen = false;
    if (id === "menu-export") this.downloadResult = { path: "/tmp/out/project.zip", suggestedFilename: "project.zip" };
  }

  override async press(key: string): Promise<void> {
    await super.press(key);
    if (key === "Escape") {
      this.dialogOpen = false;
      this.menuOpen = false;
    }
  }

  override async doubleClickElement(id: string): Promise<void> {
    this.clicks.push(`dbl:${id}`);
    if (id.startsWith("usm-asset-")) this.scriptOpen = true;
  }

  override async evaluate<T>(fn: string): Promise<T> {
    if (fn.includes("usm-dlg-")) {
      if (!this.dialogOpen) return { found: false, text: "", controls: [], links: [] } as T;
      const controls = [
        { id: "dlg-public", tag: "button", role: "radio", label: "Public", checked: this.visibility === "public" },
        { id: "dlg-unlisted", tag: "button", role: "radio", label: "Unlisted", checked: this.visibility === "unlisted" },
        { id: "dlg-touch", tag: "button", role: "switch", label: "Touch controls", checked: this.touch },
        { id: "dlg-rights", tag: "button", role: "checkbox", label: "I confirm I have the rights to publish", checked: this.rightsChecked },
        { id: "dlg-confirm", tag: "button", role: "button", label: "Update Unity Play" },
        { id: "dlg-close", tag: "button", role: "button", label: "Close" },
      ];
      const text = this.published
        ? "Published on Unity Play https://play.unity.com/en/games/abc123/neon"
        : "Publish Unity Play Details Access Visibility Gameplay Touch controls";
      const links = this.published ? [{ text: "Open", href: "https://play.unity.com/en/games/abc123/neon" }] : [];
      return { found: true, text, controls, links } as T;
    }
    if (fn.includes("usm-asset-")) {
      if (!this.projectOpen) return { open: false, items: [] } as T;
      return {
        open: true,
        items: [
          { name: "Assets", kind: "folder", depth: 1, id: "usm-asset-0", source: "tree" },
          { name: "Scripts", kind: "folder", depth: 2, id: "usm-asset-1", source: "tree" },
          { name: "Player.luau", kind: "file", depth: 3, id: "usm-asset-2", source: "tree" },
          { name: "Enemy.luau", kind: "file", depth: 3, id: "usm-asset-3", source: "tree" },
          { name: "hero.glb", kind: "file", depth: 2, id: "usm-asset-4", source: "tree" },
        ],
      } as T;
    }
    if (fn.includes("cm-editor")) {
      return (this.scriptOpen ? { editor: "codemirror6", source: "local Player = {}\nreturn Player" } : { editor: null, source: null }) as T;
    }
    if (fn.includes("usm-menu-")) {
      return (this.menuOpen
        ? [
            { id: "menu-settings", label: "Settings", role: "menuitem", disabled: false },
            { id: "menu-export", label: "Export project", role: "menuitem", disabled: false },
          ]
        : []) as T;
    }
    return undefined as T;
  }
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "spark-project-"));
  const driver = new SparkProjectDriver();
  const runtime = new SparkRuntime({
    config: loadRuntimeConfig({ stateDir: dir, recordingDir: join(dir, "rec"), procedureLogPath: join(dir, "p.md") }),
    driver,
    profile: loadDefaultProfile(),
  });
  return { dir, driver, runtime };
}

function textOf(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  return content.find((item) => item.type === "text")?.text ?? "";
}

describe("publish, assets, scripts, export", () => {
  it("matches the live toolbar Publish and Menu buttons", () => {
    const profile = loadDefaultProfile();
    const elements = [
      el({ id: "publish", text: "Publish" }),
      el({ id: "menu", text: "", ariaLabel: "Menu", name: "Menu" }),
    ];
    expect(matchTarget("publishButton", profile.targets.publishButton!, elements).hit?.element.id).toBe("publish");
    expect(matchTarget("mainMenu", profile.targets.mainMenu!, elements).hit?.element.id).toBe("menu");
  });

  it("dry-run publish opens and inspects the dialog without confirming", async () => {
    const { driver, runtime } = await setup();
    const result = await runtime.publish({ dryRun: true, visibility: "unlisted", touchControls: false });
    expect(result.dryRun).toBe(true);
    expect(result.published).toBe(false);
    expect(result.dialogOpened).toBe(true);
    expect(result.wouldClick).toContain("visibility:unlisted");
    expect(result.wouldClick).toContain("touchControls:false");
    expect(result.wouldClick).toContain("Update Unity Play");
    expect(driver.confirmClicks).toBe(0);
    expect(driver.visibility).toBe("public");
    expect(driver.dialogOpen).toBe(false);
  });

  it("publishes after confirming rights and returns the Unity Play URL", async () => {
    const { driver, runtime } = await setup();
    const result = await runtime.publish({ visibility: "unlisted", timeoutSec: 5 });
    expect(driver.visibility).toBe("unlisted");
    expect(driver.rightsChecked).toBe(true);
    expect(result.published).toBe(true);
    expect(result.playUrl).toBe("https://play.unity.com/en/games/abc123/neon");
  });

  it("lists Project window assets with path and filter", async () => {
    const { runtime } = await setup();
    const all = await runtime.listAssets({});
    expect(all.projectWindowOpen).toBe(true);
    expect(all.assets.map((asset) => asset.path)).toContain("Assets/Scripts/Player.luau");
    const scripts = await runtime.listAssets({ path: "Assets/Scripts" });
    expect(scripts.assets.map((asset) => asset.name).sort()).toEqual(["Enemy.luau", "Player.luau"]);
    const filtered = await runtime.listAssets({ filter: "\\.glb$" });
    expect(filtered.assets.map((asset) => asset.name)).toEqual(["hero.glb"]);
  });

  it("opens a script and returns its source", async () => {
    const { driver, runtime } = await setup();
    const result = await runtime.readScript({ path: "Assets/Scripts/Player.luau" });
    expect(result.found).toBe(true);
    expect(result.editor).toBe("codemirror6");
    expect(result.source).toContain("return Player");
    expect(driver.clicks).toContain("dbl:usm-asset-2");
    const missing = await runtime.readScript({ path: "Nope.luau" });
    expect(missing.found).toBe(false);
  });

  it("finds Export project in the main menu; dry run does not download", async () => {
    const { driver, runtime } = await setup();
    const dry = await runtime.exportProject({ dryRun: true });
    expect(dry.action).toBe("Export project");
    expect(dry.exported).toBe(false);
    expect(driver.downloads).toHaveLength(0);
    const real = await runtime.exportProject({ outputDir: "/tmp/out" });
    expect(real.exported).toBe(true);
    expect(real.file).toBe("/tmp/out/project.zip");
  });

  it("registers 21 MCP tools including the new publish and project tools", async () => {
    const { runtime } = await setup();
    const server = createMcpServer(runtime);
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const listed = await client.listTools();
    expect(listed.tools).toHaveLength(MCP_TOOL_NAMES.length);
    expect(MCP_TOOL_NAMES.length).toBeGreaterThanOrEqual(21);
    for (const name of ["spark_publish", "spark_list_assets", "spark_read_script", "spark_export_project"]) {
      expect(listed.tools.map((tool) => tool.name)).toContain(name);
    }
    const dry = await client.callTool({ name: "spark_publish", arguments: { dryRun: true } });
    expect(textOf(dry)).toContain('"dryRun": true');
    const assets = await client.callTool({ name: "spark_list_assets", arguments: { filter: "luau" } });
    expect(textOf(assets)).toContain("Player.luau");
  });
});
