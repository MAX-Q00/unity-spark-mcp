import { z } from "zod";
import type { SparkRuntime } from "../spark/runtime.js";
import { errorMessage } from "../errors.js";

export const MCP_TOOL_NAMES = [
  "spark_status",
  "spark_inspect_ui",
  "spark_list_projects",
  "spark_create_project",
  "spark_open_project",
  "spark_import_assets",
  "spark_send_prompt",
  "spark_stop_agent",
  "spark_playtest",
  "spark_get_console",
  "spark_get_credits",
  "spark_screenshot",
  "spark_recorder_start",
  "spark_recorder_stop",
  "spark_recorder_status",
  "spark_log_procedure",
  "spark_publish",
  "spark_list_assets",
  "spark_read_script",
  "spark_export_project",
  "spark_clear_save_data",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export interface ToolDefinition {
  name: McpToolName;
  description: string;
  inputSchema: z.ZodObject<z.ZodRawShape>;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

function jsonResult(data: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function errorResult(error: unknown): { isError: true; content: Array<{ type: "text"; text: string }> } {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ error: errorMessage(error) }, null, 2) }],
  };
}

export function createToolDefinitions(runtime: SparkRuntime): ToolDefinition[] {
  return [
    {
      name: "spark_status",
      description: "Connection state, active project URL/IDs, Spark version, busy/idle state, credit balance, Console error count, and Spark banners (offline, atCapacity).",
      inputSchema: z.object({}),
      handler: async () => runtime.status(),
    },
    {
      name: "spark_inspect_ui",
      description: "Beta-resilience DOM/selector health check with live button/tab dump and selector update suggestions.",
      inputSchema: z.object({}),
      handler: async () => runtime.inspect(),
    },
    {
      name: "spark_list_projects",
      description: "List Unity Spark projects visible on the Home screen.",
      inputSchema: z.object({}),
      handler: async () => runtime.listProjects(),
    },
    {
      name: "spark_create_project",
      description: "Create a new Unity Spark project from the Home screen.",
      inputSchema: z.object({ name: z.string().min(1) }),
      handler: async (args) => runtime.createProject(String(args.name)),
    },
    {
      name: "spark_open_project",
      description: "Open a Unity Spark project by name or URL.",
      inputSchema: z.object({ query: z.string().min(1) }),
      handler: async (args) => runtime.openProject(String(args.query)),
    },
    {
      name: "spark_import_assets",
      description: "Upload local files (.glb, .fbx, .mp3, .wav, .png, etc.) into Spark Assets/ and verify they appear.",
      inputSchema: z.object({ paths: z.array(z.string()).min(1) }),
      handler: async (args) => runtime.importAssets(args.paths as string[]),
    },
    {
      name: "spark_send_prompt",
      description: "Submit a prompt to the Spark assistant with optional wait, auto-approve, timeout, and credit tracking.",
      inputSchema: z.object({
        prompt: z.string().min(1),
        waitForCompletion: z.boolean().optional(),
        autoApprove: z.boolean().optional(),
        timeoutSec: z.number().positive().optional(),
        trackCredits: z.boolean().optional(),
        clearComposer: z.boolean().optional(),
      }),
      handler: async (args) =>
        runtime.sendPrompt(String(args.prompt), {
          waitForCompletion: args.waitForCompletion as boolean | undefined,
          autoApprove: args.autoApprove as boolean | undefined,
          timeoutSec: args.timeoutSec as number | undefined,
          trackCredits: args.trackCredits as boolean | undefined,
          clearComposer: args.clearComposer as boolean | undefined,
        }),
    },
    {
      name: "spark_stop_agent",
      description: "Abort an active Spark generation cleanly.",
      inputSchema: z.object({}),
      handler: async () => runtime.stopAgent(),
    },
    {
      name: "spark_playtest",
      description: "Trigger Spark auto-playtest or live Play mode, optionally send WASD/Space/clicks, and capture screenshots.",
      inputSchema: z.object({
        mode: z.enum(["auto", "live"]).optional(),
        durationSec: z.number().positive().optional(),
        screenshots: z.boolean().optional(),
        inputs: z
          .array(
            z.object({
              key: z.string().optional(),
              holdMs: z.number().optional(),
              click: z.object({ x: z.number(), y: z.number() }).optional(),
            }),
          )
          .optional(),
      }),
      handler: async (args) =>
        runtime.playtest({
          mode: args.mode as "auto" | "live" | undefined,
          durationSec: args.durationSec as number | undefined,
          screenshots: args.screenshots as boolean | undefined,
          inputs: args.inputs as Array<{ key?: string; holdMs?: number; click?: { x: number; y: number } }> | undefined,
        }),
    },
    {
      name: "spark_get_console",
      description: "Switch to the Console tab and return structured errors, warnings, and logs.",
      inputSchema: z.object({}),
      handler: async () => runtime.getConsole(),
    },
    {
      name: "spark_get_credits",
      description: "Parse daily/promo credit usage and session burn history, including budget warnings.",
      inputSchema: z.object({}),
      handler: async () => runtime.getCredits(),
    },
    {
      name: "spark_screenshot",
      description: "Capture a viewport or full-editor screenshot with optional sensitive-region redaction boxes.",
      inputSchema: z.object({
        fullPage: z.boolean().optional(),
        type: z.enum(["png", "jpeg"]).optional(),
        outputPath: z.string().optional(),
        redact: z
          .array(
            z.object({
              x: z.number(),
              y: z.number(),
              width: z.number(),
              height: z.number(),
              label: z.string().optional(),
            }),
          )
          .optional(),
      }),
      handler: async (args) =>
        runtime.screenshot({
          fullPage: args.fullPage as boolean | undefined,
          type: args.type as "png" | "jpeg" | undefined,
          outputPath: args.outputPath as string | undefined,
          redact: args.redact as Array<{ x: number; y: number; width: number; height: number; label?: string }> | undefined,
        }),
    },
    {
      name: "spark_recorder_start",
      description: "Start crash-safe ffmpeg screen recording after a disk-space preflight guard.",
      inputSchema: z.object({}),
      handler: async () => runtime.recorder.start(),
    },
    {
      name: "spark_recorder_stop",
      description: "Stop the ffmpeg screen recorder and return captured segment files.",
      inputSchema: z.object({}),
      handler: async () => runtime.recorder.stop(),
    },
    {
      name: "spark_recorder_status",
      description: "Return recorder state, PID, and output pattern.",
      inputSchema: z.object({}),
      handler: async () => runtime.recorder.status(),
    },
    {
      name: "spark_log_procedure",
      description: "Append a timestamped Markdown procedure entry for devlog/video narration.",
      inputSchema: z.object({
        phase: z.string().min(1),
        promptSummary: z.string().optional(),
        creditDelta: z.number().optional(),
        creditsAfter: z.number().optional(),
        consoleStatus: z.string().optional(),
        recordingFile: z.string().optional(),
        notes: z.string().optional(),
      }),
      handler: async (args) =>
        runtime.logProcedure({
          phase: String(args.phase),
          promptSummary: args.promptSummary as string | undefined,
          creditDelta: args.creditDelta as number | undefined,
          creditsAfter: args.creditsAfter as number | undefined,
          consoleStatus: args.consoleStatus as string | undefined,
          recordingFile: args.recordingFile as string | undefined,
          notes: args.notes as string | undefined,
        }),
    },
    {
      name: "spark_publish",
      description:
        "Publish or update the open project on Unity Play via Spark's Publish dialog. Optional visibility (public/unlisted) and touchControls. dryRun opens and inspects the dialog, reports what would be clicked, closes it, and never publishes.",
      inputSchema: z.object({
        visibility: z.enum(["public", "unlisted"]).optional(),
        touchControls: z.boolean().optional(),
        dryRun: z.boolean().optional(),
        timeoutSec: z.number().positive().optional(),
      }),
      handler: async (args) =>
        runtime.publish({
          visibility: args.visibility as "public" | "unlisted" | undefined,
          touchControls: args.touchControls as boolean | undefined,
          dryRun: args.dryRun as boolean | undefined,
          timeoutSec: args.timeoutSec as number | undefined,
        }),
    },
    {
      name: "spark_list_assets",
      description: "List visible files and folders in Spark's Project window (Assets tree/tiles), with optional path and name filter.",
      inputSchema: z.object({
        path: z.string().optional(),
        filter: z.string().optional(),
      }),
      handler: async (args) =>
        runtime.listAssets({
          path: args.path as string | undefined,
          filter: args.filter as string | undefined,
        }),
    },
    {
      name: "spark_read_script",
      description: "Open a script by name or path from the Project window and return its source text from the Script editor.",
      inputSchema: z.object({ path: z.string().min(1) }),
      handler: async (args) => runtime.readScript({ path: String(args.path) }),
    },
    {
      name: "spark_export_project",
      description:
        "Locate Spark's Export / Download project action (toolbar or main Menu) and trigger it, saving the download to outputDir. dryRun reports the action that would be clicked without downloading.",
      inputSchema: z.object({
        outputDir: z.string().optional(),
        dryRun: z.boolean().optional(),
        timeoutSec: z.number().positive().optional(),
      }),
      handler: async (args) =>
        runtime.exportProject({
          outputDir: args.outputDir as string | undefined,
          dryRun: args.dryRun as boolean | undefined,
          timeoutSec: args.timeoutSec as number | undefined,
        }),
    },
    {
      name: "spark_clear_save_data",
      description:
        "Clear the browser-local game save data for the open project via the Unity Spark logo menu > Clear game save data > Clear. IRREVERSIBLE. Requires confirm: true (otherwise refuses without clicking). The game must not be running: if it is in Play mode, returns an error unless stopIfPlaying is true, which clicks Stop first. Selectors are docs-based, pending live verification.",
      inputSchema: z.object({
        confirm: z.boolean().optional().describe("Must be true to confirm this irreversible action"),
        stopIfPlaying: z.boolean().optional().describe("Stop Play mode first if the game is running (default false)"),
      }),
      handler: async (args) =>
        runtime.clearSaveData({
          confirm: args.confirm as boolean | undefined,
          stopIfPlaying: args.stopIfPlaying as boolean | undefined,
        }),
    },
  ];
}

export async function invokeTool(
  runtime: SparkRuntime,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  const tool = createToolDefinitions(runtime).find((item) => item.name === name);
  if (!tool) {
    return errorResult(new Error(`Unknown tool ${name}`));
  }
  try {
    const parsed = tool.inputSchema.parse(args);
    const data = await tool.handler(parsed as Record<string, unknown>);
    return jsonResult(data);
  } catch (error) {
    return errorResult(error);
  }
}
