import { z } from "zod";
import type { SparkRuntime } from "../spark/runtime.js";
import { SparkError } from "../errors.js";
import { toStructuredError } from "./error-codes.js";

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
  "spark_get_app_state",
  "spark_list_scripts",
  "spark_get_script",
  "spark_search_scripts",
  "spark_get_hierarchy",
  "spark_inspect_object",
  "spark_list_library",
  "spark_list_checks",
  "spark_validate_draft",
  "spark_list_save_data",
  "spark_get_publish_state",
  "spark_list_checkpoints",
  "spark_get_spark_console",
  "spark_get_agent_controls",
  "spark_approve_action",
  "spark_restore_checkpoint",
  "spark_delete_save_entry",
  "spark_set_agent_mode",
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
    content: [{ type: "text", text: JSON.stringify(toStructuredError(error), null, 2) }],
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
      description:
        "Run Spark's own auto-playtest (mode 'auto', the default; DOM-only). mode 'live' and inputs send keyboard/mouse/Pointer Lock input to the WebGL canvas, which moves the user's cursor, so they are refused with CANVAS_INPUT_BLOCKED unless allowCanvasInput: true is passed explicitly.",
      inputSchema: z.object({
        mode: z.enum(["auto", "live"]).optional(),
        allowCanvasInput: z
          .boolean()
          .optional()
          .describe("Must be true to allow mode 'live' or inputs, which drive the WebGL canvas. Default false."),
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
          allowCanvasInput: args.allowCanvasInput as boolean | undefined,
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
    {
      name: "spark_get_app_state",
      description: "Read-only: Spark app state from window.spark.app.getAppState (EditingDraft/play state, isPlaying, timeScale, build) without clicking anything.",
      inputSchema: z.object({}),
      handler: async () => runtime.getAppState(),
    },
    {
      name: "spark_list_scripts",
      description: "Read-only: list Luau scripts via window.spark.script.list (name, guid, faulty flag). Optional name filter.",
      inputSchema: z.object({ filter: z.string().optional() }),
      handler: async (args) => runtime.listScripts({ filter: args.filter as string | undefined }),
    },
    {
      name: "spark_get_script",
      description:
        "Read-only: return a Luau script's source via window.spark.script.get without opening the Script editor or changing tabs. Accepts a script name, Assets path, or guid; optional line range and outline.",
      inputSchema: z.object({
        name: z.string().min(1),
        outline: z.boolean().optional(),
        startLine: z.number().int().positive().optional(),
        endLine: z.number().int().positive().optional(),
      }),
      handler: async (args) =>
        runtime.getScript({
          name: String(args.name),
          outline: args.outline as boolean | undefined,
          startLine: args.startLine as number | undefined,
          endLine: args.endLine as number | undefined,
        }),
    },
    {
      name: "spark_search_scripts",
      description: "Read-only: search all Luau script sources via window.spark.script.search; returns script, line, and matching text.",
      inputSchema: z.object({ query: z.string().min(1), limit: z.number().int().positive().optional() }),
      handler: async (args) => runtime.searchScripts({ query: String(args.query), limit: args.limit as number | undefined }),
    },
    {
      name: "spark_get_hierarchy",
      description:
        "Read-only: scene hierarchy via window.spark.gameObject. Without arguments returns the root summary; parentId lists children of one object; query searches by name (or component type with mode \"type\").",
      inputSchema: z.object({
        parentId: z.string().optional(),
        query: z.string().optional(),
        mode: z.enum(["name", "type"]).optional(),
        limit: z.number().int().positive().optional(),
      }),
      handler: async (args) =>
        runtime.getHierarchy({
          parentId: args.parentId as string | undefined,
          query: args.query as string | undefined,
          mode: args.mode as "name" | "type" | undefined,
          limit: args.limit as number | undefined,
        }),
    },
    {
      name: "spark_inspect_object",
      description:
        "Read-only: inspect a GameObject (transform, tag, layer) and its component list via window.spark.gameObject.get and component.list; pass component to include that component's property values (e.g. PlayerHealth maxHp).",
      inputSchema: z.object({
        instanceId: z.string().optional(),
        name: z.string().optional(),
        component: z.string().optional(),
      }),
      handler: async (args) =>
        runtime.inspectObject({
          instanceId: args.instanceId as string | undefined,
          name: args.name as string | undefined,
          component: args.component as string | undefined,
        }),
    },
    {
      name: "spark_list_library",
      description:
        "Read-only: list the asset library via window.spark.asset.children (roots: Built-in Assets, My Assets, Built-in Logic, My Logic) or search it with query via asset.searchLibrary.",
      inputSchema: z.object({
        folderGuid: z.string().optional(),
        query: z.string().optional(),
        limit: z.number().int().positive().optional(),
      }),
      handler: async (args) =>
        runtime.listLibrary({
          folderGuid: args.folderGuid as string | undefined,
          query: args.query as string | undefined,
          limit: args.limit as number | undefined,
        }),
    },
    {
      name: "spark_list_checks",
      description: "Read-only: list Spark saved checks via window.spark.savedCheck.getAll (name, protects, step count). includeSpec returns full step specs.",
      inputSchema: z.object({ includeSpec: z.boolean().optional() }),
      handler: async (args) => runtime.listChecks({ includeSpec: args.includeSpec as boolean | undefined }),
    },
    {
      name: "spark_validate_draft",
      description: "Read-only: run window.spark.gameplay.validateDraft and read window.spark.observe.errors (script errors).",
      inputSchema: z.object({}),
      handler: async () => runtime.validateDraft(),
    },
    {
      name: "spark_list_save_data",
      description: "Read-only: list browser-local game save data entries (kind, key, size, value) via window.spark.saveData.getSaveDataEntries. Never deletes.",
      inputSchema: z.object({ prefix: z.string().optional(), includeValues: z.boolean().optional() }),
      handler: async (args) =>
        runtime.listSaveData({ prefix: args.prefix as string | undefined, includeValues: args.includeValues as boolean | undefined }),
    },
    {
      name: "spark_get_publish_state",
      description: "Read-only: Unity Play / Playground publish state via window.spark.draft.publishState (hasPublished, url, changesNotLive, visibility) plus active publish jobs. Never publishes.",
      inputSchema: z.object({}),
      handler: async () => runtime.getPublishState(),
    },
    {
      name: "spark_list_checkpoints",
      description: "Read-only: Change History entries and markers via window.spark.changeHistory.list / listMarkers. Does not restore.",
      inputSchema: z.object({ limit: z.number().int().positive().optional(), includeMarkers: z.boolean().optional() }),
      handler: async (args) =>
        runtime.listCheckpoints({ limit: args.limit as number | undefined, includeMarkers: args.includeMarkers as boolean | undefined }),
    },
    {
      name: "spark_get_spark_console",
      description: "Read-only: Console entries (level, message, source, repeat count) via window.spark.observe.console without switching tabs. Optional level filter.",
      inputSchema: z.object({ level: z.enum(["error", "warning", "log"]).optional() }),
      handler: async (args) => runtime.getSparkConsole({ level: args.level as "error" | "warning" | "log" | undefined }),
    },
    {
      name: "spark_get_agent_controls",
      description:
        "Read-only DOM snapshot of the composer controls (Playtest mode, No questions asked, Model/thinking, Layout), whether the agent looks busy, visible pending approval/continue buttons, and composer file input count. Clicks nothing.",
      inputSchema: z.object({}),
      handler: async () => runtime.getAgentControls(),
    },
    {
      name: "spark_approve_action",
      description:
        "Answer a pending Spark approval card (Deny / Allow once / Always allow). action 'allow_once' clicks only 'Allow once' or 'Approve', and only when the card's functionId (React fiber) or title exactly matches an entry in allowFunctions; delete/remove/publish/purchase-type cards are never approved. action 'deny' clicks 'Deny'. Never clicks 'Always allow'. dryRun reports without clicking.",
      inputSchema: z.object({
        action: z.enum(["allow_once", "deny"]).optional(),
        allowFunctions: z.array(z.string()).optional().describe("Exact function ids or card titles that may be approved. Required for allow_once."),
        index: z.number().int().nonnegative().optional(),
        dryRun: z.boolean().optional(),
      }),
      handler: async (args) =>
        runtime.approveAction({
          action: args.action as "allow_once" | "deny" | undefined,
          allowFunctions: args.allowFunctions as string[] | undefined,
          index: args.index as number | undefined,
          dryRun: args.dryRun as boolean | undefined,
        }),
    },
    {
      name: "spark_restore_checkpoint",
      description:
        "Restore the draft to a Change History position via window.spark.changeHistory.restore(position). DESTRUCTIVE: rewrites the draft. Requires confirm: true; refuses while in Play mode or for a position beyond the current head.",
      inputSchema: z.object({
        position: z.number().int().nonnegative(),
        confirm: z.boolean().optional().describe("Must be true to restore"),
      }),
      handler: async (args) => runtime.restoreCheckpoint({ position: args.position as number, confirm: args.confirm as boolean | undefined }),
    },
    {
      name: "spark_delete_save_entry",
      description:
        "Delete ONE game save-data entry via window.spark.saveData.deleteSaveDataEntry(kind, key). DESTRUCTIVE. Requires confirm: true, the exact key listed in allowKeys, and allowProtected: true when the key is not a test key (no 'qa'/'test'). Blank keys are refused. Never clears all save data.",
      inputSchema: z.object({
        key: z.string(),
        kind: z.string().optional().describe("Save entry kind, default 'kv'"),
        confirm: z.boolean().optional(),
        allowKeys: z.array(z.string()).optional(),
        allowProtected: z.boolean().optional(),
      }),
      handler: async (args) =>
        runtime.deleteSaveEntry({
          key: String(args.key ?? ""),
          kind: args.kind as string | undefined,
          confirm: args.confirm as boolean | undefined,
          allowKeys: args.allowKeys as string[] | undefined,
          allowProtected: args.allowProtected as boolean | undefined,
        }),
    },
    {
      name: "spark_set_agent_mode",
      description:
        "Change composer settings with DOM-only clicks on the composer menus: playtestMode (auto/guided/off), noQuestionsAsked (on/off), model, thinking (balanced/deep/quick). agentMode (agent/plan) has no DOM control; Spark uses /mode slash commands, so it is reported as not changed. dryRun opens the menu, lists options, and closes it without selecting.",
      inputSchema: z.object({
        playtestMode: z.enum(["auto", "guided", "off"]).optional(),
        noQuestionsAsked: z.enum(["on", "off"]).optional(),
        model: z.string().optional(),
        thinking: z.enum(["balanced", "deep", "quick"]).optional(),
        agentMode: z.enum(["agent", "plan"]).optional(),
        dryRun: z.boolean().optional(),
      }),
      handler: async (args) =>
        runtime.setAgentMode({
          playtestMode: args.playtestMode as "auto" | "guided" | "off" | undefined,
          noQuestionsAsked: args.noQuestionsAsked as "on" | "off" | undefined,
          model: args.model as string | undefined,
          thinking: args.thinking as "balanced" | "deep" | "quick" | undefined,
          agentMode: args.agentMode as "agent" | "plan" | undefined,
          dryRun: args.dryRun as boolean | undefined,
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
    return errorResult(new SparkError("UNKNOWN_TOOL", `Unknown tool ${name}`));
  }
  try {
    const parsed = tool.inputSchema.parse(args);
    const data = await tool.handler(parsed as Record<string, unknown>);
    return jsonResult(data);
  } catch (error) {
    return errorResult(error);
  }
}
