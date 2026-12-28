import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SparkRuntime } from "../spark/runtime.js";
import { toStructuredError } from "./error-codes.js";

export const RESOURCE_URIS = [
  "spark://state",
  "spark://console",
  "spark://credits",
  "spark://scripts",
  "spark://hierarchy",
  "spark://assets",
  "spark://checks",
  "spark://save-data",
  "spark://checkpoints",
  "spark://publish-state",
  "spark://agent-controls",
] as const;

export const SCRIPT_TEMPLATE_URI = "spark://script/{name}";

type Reader = (runtime: SparkRuntime) => Promise<unknown>;

const READERS: Record<(typeof RESOURCE_URIS)[number], { title: string; description: string; read: Reader }> = {
  "spark://state": {
    title: "Spark editor state",
    description: "Connection status plus window.spark.app.getAppState (play state, timeScale, build).",
    read: async (rt) => ({ status: await rt.status(), appState: await rt.getAppState().catch((e: unknown) => toStructuredError(e)) }),
  },
  "spark://console": {
    title: "Spark Console",
    description: "Console entries from window.spark.observe.console (falls back to the Console tab reader).",
    read: async (rt) => rt.getSparkConsole().catch(() => rt.getConsole()),
  },
  "spark://credits": { title: "Spark credits", description: "Credit balance, budget warning, and session burn history.", read: (rt) => rt.getCredits() },
  "spark://scripts": { title: "Luau scripts", description: "All Luau scripts (name, guid) from window.spark.script.list.", read: (rt) => rt.listScripts() },
  "spark://hierarchy": { title: "Scene hierarchy", description: "Scene root summary from window.spark.gameObject.getSceneObjectsSummary.", read: (rt) => rt.getHierarchy() },
  "spark://assets": { title: "Asset library roots", description: "Asset library root folders from window.spark.asset.children.", read: (rt) => rt.listLibrary() },
  "spark://checks": { title: "Saved checks", description: "Saved checks from window.spark.savedCheck.getAll.", read: (rt) => rt.listChecks() },
  "spark://save-data": { title: "Game save data", description: "Browser-local save data entries from window.spark.saveData.getSaveDataEntries.", read: (rt) => rt.listSaveData() },
  "spark://checkpoints": { title: "Change history", description: "Change History entries and markers (read-only, never restores).", read: (rt) => rt.listCheckpoints() },
  "spark://publish-state": { title: "Publish state", description: "Unity Play / Playground publish state (read-only, never publishes).", read: (rt) => rt.getPublishState() },
  "spark://agent-controls": { title: "Agent controls", description: "Composer controls, busy state, and pending approval buttons (DOM snapshot).", read: (rt) => rt.getAgentControls() },
};

function jsonContents(uri: string, data: unknown) {
  return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }] };
}

export async function readSparkResource(runtime: SparkRuntime, uri: string): Promise<unknown> {
  const reader = READERS[uri as (typeof RESOURCE_URIS)[number]];
  if (!reader) {
    throw new Error(`Unknown resource ${uri}`);
  }
  try {
    return await reader.read(runtime);
  } catch (error) {
    return toStructuredError(error);
  }
}

export function registerSparkResources(server: McpServer, runtime: SparkRuntime): void {
  for (const uri of RESOURCE_URIS) {
    const meta = READERS[uri];
    server.registerResource(
      uri.replace("spark://", "spark-"),
      uri,
      { title: meta.title, description: meta.description, mimeType: "application/json" },
      async () => jsonContents(uri, await readSparkResource(runtime, uri)),
    );
  }

  server.registerResource(
    "spark-script",
    new ResourceTemplate(SCRIPT_TEMPLATE_URI, { list: undefined }),
    {
      title: "Luau script source",
      description: "Source of one Luau script by name or guid, read through window.spark.script.get.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const raw = variables.name;
      const name = decodeURIComponent(Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? ""));
      let data: unknown;
      try {
        data = await runtime.getScript({ name });
      } catch (error) {
        data = toStructuredError(error);
      }
      return jsonContents(uri.href, data);
    },
  );
}
