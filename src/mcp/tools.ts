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
  "spark_snapshot_save_data",
  "spark_diff_save_data",
  "spark_restore_save_data",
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
      inputSchema: z.object({ name: z.string().min(1).describe("Name for the new Unity Spark project") }),
      handler: async (args) => runtime.createProject(String(args.name)),
    },
    {
      name: "spark_open_project",
      description: "Open a Unity Spark project by name or URL.",
      inputSchema: z.object({ query: z.string().min(1).describe("Project name or Unity Spark project URL to open") }),
      handler: async (args) => runtime.openProject(String(args.query)),
    },
    {
      name: "spark_import_assets",
      description: "Upload local files (.glb, .fbx, .mp3, .wav, .png, etc.) into Spark Assets/ and verify they appear.",
      inputSchema: z.object({ paths: z.array(z.string().describe("Absolute local file path to upload")).min(1).describe("Local files to import into Assets/ (.glb, .fbx, .mp3, .wav, .png, etc.)") }),
      handler: async (args) => runtime.importAssets(args.paths as string[]),
    },
    {
      name: "spark_send_prompt",
      description: "Submit a prompt to the Spark assistant with optional wait, auto-approve, timeout, and credit tracking.",
      inputSchema: z.object({
        prompt: z.string().min(1).describe("Prompt text to send to the Spark assistant"),
        waitForCompletion: z.boolean().optional().describe("Wait until Spark finishes generating before returning (default true)"),
        autoApprove: z.boolean().optional().describe("Click short, exact safe approval labels (e.g. Approve, Allow once, Continue) while waiting. Never clicks delete or publish actions"),
        timeoutSec: z.number().positive().optional().describe("Maximum seconds to wait for completion"),
        trackCredits: z.boolean().optional().describe("Record credit balance before and after the prompt"),
        clearComposer: z.boolean().optional().describe("Clear any existing composer text before typing the prompt"),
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
        mode: z.enum(["auto", "live"]).optional().describe("'auto' (default) runs Spark's own DOM-only auto-playtest. 'live' drives the WebGL canvas and is refused unless allowCanvasInput is true"),
        allowCanvasInput: z
          .boolean()
          .optional()
          .describe("Must be true to allow mode 'live' or inputs, which drive the WebGL canvas. Default false."),
        durationSec: z.number().positive().optional().describe("How many seconds to let the playtest run"),
        screenshots: z.boolean().optional().describe("Capture screenshots during the playtest"),
        inputs: z
          .array(
            z
              .object({
              key: z.string().optional().describe("Keyboard key to press, e.g. 'w' or 'Space'"),
              holdMs: z.number().optional().describe("How long to hold the key, in milliseconds"),
              click: z.object({ x: z.number().describe("Canvas x coordinate in pixels"), y: z.number().describe("Canvas y coordinate in pixels") }).optional().describe("Canvas point to click"),
            })
              .describe("One input step: a key press, a canvas click, or both"),
          )
          .optional().describe("Canvas input sequence for mode 'live' only. Blocked with CANVAS_INPUT_BLOCKED unless allowCanvasInput is true"),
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
      description: "DOM fallback for the Console: switches the editor to the Console tab and reads the visible errors, warnings, and logs. Prefer spark_get_spark_console, which reads window.spark.observe.console without switching tabs; use this tool when window.spark is unavailable (SPARK_API_UNAVAILABLE) or to cross-check the visible Console.",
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
        fullPage: z.boolean().optional().describe("Capture the full editor page instead of the viewport"),
        type: z.enum(["png", "jpeg"]).optional().describe("Image format (default png)"),
        outputPath: z.string().optional().describe("Local file path to save the screenshot; a default path is used if omitted"),
        redact: z
          .array(
            z
              .object({
              x: z.number().describe("Left edge in pixels"),
              y: z.number().describe("Top edge in pixels"),
              width: z.number().describe("Width in pixels"),
              height: z.number().describe("Height in pixels"),
              label: z.string().optional().describe("Optional label for this redaction box"),
            })
              .describe("One rectangle to blur"),
          )
          .optional().describe("Rectangles to blur before saving (e.g. account email, URL bar)"),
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
        phase: z.string().min(1).describe("Phase or step name for this procedure entry"),
        promptSummary: z.string().optional().describe("Short summary of the prompt sent in this phase"),
        creditDelta: z.number().optional().describe("Credits spent during this phase"),
        creditsAfter: z.number().optional().describe("Credit balance after this phase"),
        consoleStatus: z.string().optional().describe("Console result for this phase, e.g. '0 errors'"),
        recordingFile: z.string().optional().describe("Recording file associated with this phase"),
        notes: z.string().optional().describe("Free-form notes"),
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
        visibility: z.enum(["public", "unlisted"]).optional().describe("Unity Play visibility to set, if changing it"),
        touchControls: z.boolean().optional().describe("Enable or disable touch controls for the published game"),
        dryRun: z.boolean().optional().describe("Open and inspect the Publish dialog, report what would be clicked, then close it without publishing"),
        timeoutSec: z.number().positive().optional().describe("Maximum seconds to wait for the publish flow"),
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
      description: "DOM fallback for assets: lists the files and folders currently visible in Spark's Project window (Assets tree/tiles), with optional path and name filter. Prefer spark_list_library, which reads the full asset library through window.spark without touching the UI; use this tool when window.spark is unavailable (SPARK_API_UNAVAILABLE) or to see what the Project window shows.",
      inputSchema: z.object({
        path: z.string().optional().describe("Project window folder to list, e.g. 'Assets/Scripts'"),
        filter: z.string().optional().describe("Case-insensitive name filter"),
      }),
      handler: async (args) =>
        runtime.listAssets({
          path: args.path as string | undefined,
          filter: args.filter as string | undefined,
        }),
    },
    {
      name: "spark_read_script",
      description: "DOM fallback for reading a script: opens it by name or path from the Project window and returns its source text from the Script editor (changes the visible tab). Prefer spark_get_script, which reads the source through window.spark without opening anything; use this tool when window.spark is unavailable (SPARK_API_UNAVAILABLE).",
      inputSchema: z.object({ path: z.string().min(1).describe("Script name or Assets path, e.g. 'Assets/Scripts/Player.luau'") }),
      handler: async (args) => runtime.readScript({ path: String(args.path) }),
    },
    {
      name: "spark_export_project",
      description:
        "Locate Spark's Export / Download project action (toolbar or main Menu) and trigger it, saving the download to outputDir. dryRun reports the action that would be clicked without downloading.",
      inputSchema: z.object({
        outputDir: z.string().optional().describe("Local directory to save the exported project download"),
        dryRun: z.boolean().optional().describe("Report the Export action that would be clicked without downloading"),
        timeoutSec: z.number().positive().optional().describe("Maximum seconds to wait for the download"),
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
      inputSchema: z.object({ filter: z.string().optional().describe("Case-insensitive script name filter") }),
      handler: async (args) => runtime.listScripts({ filter: args.filter as string | undefined }),
    },
    {
      name: "spark_get_script",
      description:
        "Preferred script reader. Read-only: return a Luau script's source via window.spark.script.get without opening the Script editor or changing tabs. Accepts a script name, Assets path, or guid; optional line range and outline. If it returns SPARK_API_UNAVAILABLE, fall back to spark_read_script (DOM Script editor).",
      inputSchema: z.object({
        name: z.string().min(1).describe("Script name, Assets path, or guid"),
        outline: z.boolean().optional().describe("Also return the script outline (classes, fields, methods) from script.outline"),
        startLine: z.number().int().positive().optional().describe("First line to return (1-based)"),
        endLine: z.number().int().positive().optional().describe("Last line to return (inclusive)"),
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
      inputSchema: z.object({ query: z.string().min(1).describe("Text to search for across all Luau scripts"), limit: z.number().int().positive().optional().describe("Maximum number of matches to return") }),
      handler: async (args) => runtime.searchScripts({ query: String(args.query), limit: args.limit as number | undefined }),
    },
    {
      name: "spark_get_hierarchy",
      description:
        "Read-only: scene hierarchy via window.spark.gameObject. Without arguments returns the root summary; parentId lists children of one object; query searches by name (or component type with mode \"type\").",
      inputSchema: z.object({
        parentId: z.string().optional().describe("List children of this GameObject instanceId instead of the scene roots"),
        query: z.string().optional().describe("Search the hierarchy by object name (or component type when mode is 'type')"),
        mode: z.enum(["name", "type"]).optional().describe("Interpret query as an object name (default) or a component type"),
        limit: z.number().int().positive().optional().describe("Maximum number of objects to return"),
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
        instanceId: z.string().optional().describe("GameObject instanceId (preferred when names are not unique)"),
        name: z.string().optional().describe("GameObject name, used when instanceId is not given"),
        component: z.string().optional().describe("Component type whose property values to include, e.g. 'Transform'"),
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
        "Preferred asset lister. Read-only: list the asset library via window.spark.asset.children (roots: Built-in Assets, My Assets, Built-in Logic, My Logic) or search it with query via asset.searchLibrary. Does not click or change tabs. If it returns SPARK_API_UNAVAILABLE, fall back to spark_list_assets (DOM Project window).",
      inputSchema: z.object({
        folderGuid: z.string().optional().describe("Library folder guid to list children of; omit for the library roots"),
        query: z.string().optional().describe("Search the asset library by name via asset.searchLibrary"),
        limit: z.number().int().positive().optional().describe("Maximum number of entries to return"),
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
      inputSchema: z.object({ includeSpec: z.boolean().optional().describe("Include each saved check's full step specs") }),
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
      inputSchema: z.object({ prefix: z.string().optional().describe("Only return entries whose key starts with this prefix"), includeValues: z.boolean().optional().describe("Include stored values (default true)") }),
      handler: async (args) =>
        runtime.listSaveData({ prefix: args.prefix as string | undefined, includeValues: args.includeValues as boolean | undefined }),
    },
    {
      name: "spark_snapshot_save_data",
      description: "Save full, untruncated browser-local game save data to a new local JSON file before a playtest. Reads window.spark.saveData.getSaveDataEntries. Never overwrites an existing file and never changes game save data.",
      inputSchema: z.object({
        outputPath: z.string().min(1).optional().describe("New .json file path; relative paths are resolved in the Unity Spark MCP state directory under save-snapshots. Omit to generate a unique path"),
        prefix: z.string().optional().describe("Only snapshot entries whose key starts with this prefix; cannot be combined with keys"),
        keys: z.array(z.string().min(1).describe("Exact save key")).min(1).optional().describe("Only snapshot these exact save keys across all kinds; cannot be combined with prefix"),
        protectedKeys: z.array(z.string().min(1).describe("Exact save key to protect")).optional().describe("Additional exact keys to protect, including test keys; all non-test keys are already protected"),
      }),
      handler: async (args) => runtime.snapshotSaveData({
        outputPath: args.outputPath as string | undefined,
        prefix: args.prefix as string | undefined,
        keys: args.keys as string[] | undefined,
        protectedKeys: args.protectedKeys as string[] | undefined,
      }),
    },
    {
      name: "spark_diff_save_data",
      description: "Read-only: compare current game save data with a saved snapshot in the same project. Ignores JSON object field order and whitespace by default; array order matters. Reports added, removed, and changed entries, flags protected keys, and returns a restore plan without applying it.",
      inputSchema: z.object({
        snapshotPath: z.string().min(1).describe("Path returned by spark_snapshot_save_data"),
        comparison: z.enum(["semantic", "exact"]).optional().describe("'semantic' (default) ignores JSON object field order and whitespace; 'exact' reports any representation change"),
        protectedKeys: z.array(z.string().min(1).describe("Exact save key to protect")).optional().describe("Additional exact keys to flag as protected in this diff; pass the same keys to spark_restore_save_data to enforce them"),
        includeValues: z.boolean().optional().describe("Include value previews and full original restore values (default true)"),
      }),
      handler: async (args) => runtime.diffSaveData({
        snapshotPath: args.snapshotPath as string,
        comparison: args.comparison as "semantic" | "exact" | undefined,
        protectedKeys: args.protectedKeys as string[] | undefined,
        includeValues: args.includeValues as boolean | undefined,
      }),
    },
    {
      name: "spark_restore_save_data",
      description: "DESTRUCTIVE: remove selected save entries created after a snapshot, using the same guards as spark_delete_save_entry, after saving a local backup. Requires confirm: true, every selected key in allowKeys, and allowProtected: true for protected keys. Refuses in Play mode or in a different project. Cannot rewrite changed or removed values; those remain in the diff restore plan for a user-approved manual restore.",
      inputSchema: z.object({
        snapshotPath: z.string().min(1).describe("Path returned by spark_snapshot_save_data"),
        keys: z.array(z.string().min(1).describe("Exact newly added save key")).min(1).describe("Exact keys of entries created after the snapshot to remove, across all kinds; must also appear in allowKeys"),
        confirm: z.boolean().optional().describe("Must be true to delete the selected save entries"),
        allowKeys: z.array(z.string().min(1).describe("Exact save key allowed to be deleted")).optional().describe("Allowlist of exact save keys that may be deleted; must contain every selected key"),
        allowProtected: z.boolean().optional().describe("Must be true to delete protected keys"),
        protectedKeys: z.array(z.string().min(1).describe("Exact save key to protect")).optional().describe("Additional exact keys to protect during this restore"),
        comparison: z.enum(["semantic", "exact"]).optional().describe("Comparison used to report remaining differences: 'semantic' (default) or 'exact'"),
      }),
      handler: async (args) => runtime.restoreSaveData({
        snapshotPath: args.snapshotPath as string,
        keys: args.keys as string[],
        confirm: args.confirm as boolean | undefined,
        allowKeys: args.allowKeys as string[] | undefined,
        allowProtected: args.allowProtected as boolean | undefined,
        protectedKeys: args.protectedKeys as string[] | undefined,
        comparison: args.comparison as "semantic" | "exact" | undefined,
      }),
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
      inputSchema: z.object({ limit: z.number().int().positive().optional().describe("Maximum number of Change History entries to return"), includeMarkers: z.boolean().optional().describe("Include Change History markers (default true)") }),
      handler: async (args) =>
        runtime.listCheckpoints({ limit: args.limit as number | undefined, includeMarkers: args.includeMarkers as boolean | undefined }),
    },
    {
      name: "spark_get_spark_console",
      description: "Preferred Console reader. Read-only: Console entries (level, message, source, repeat count) via window.spark.observe.console without switching tabs or clicking. Optional level filter. If it returns SPARK_API_UNAVAILABLE, fall back to spark_get_console (DOM Console tab reader).",
      inputSchema: z.object({ level: z.enum(["error", "warning", "log"]).optional().describe("Only return entries of this level") }),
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
        action: z.enum(["allow_once", "deny"]).optional().describe("'allow_once' (default) clicks Allow once/Approve for an allowlisted card; 'deny' clicks Deny. Always allow is never clicked"),
        allowFunctions: z.array(z.string().describe("Exact function id or card title")).optional().describe("Exact function ids or card titles that may be approved. Required for allow_once."),
        index: z.number().int().nonnegative().optional().describe("Index of the approval card to answer when several are pending"),
        dryRun: z.boolean().optional().describe("Report which card and button would be clicked without clicking"),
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
        position: z.number().int().nonnegative().describe("Change History position to restore to (from spark_list_checkpoints)"),
        confirm: z.boolean().optional().describe("Must be true to restore"),
      }),
      handler: async (args) => runtime.restoreCheckpoint({ position: args.position as number, confirm: args.confirm as boolean | undefined }),
    },
    {
      name: "spark_delete_save_entry",
      description:
        "Delete ONE game save-data entry via window.spark.saveData.deleteSaveDataEntry(kind, key). DESTRUCTIVE. Requires confirm: true, the exact key listed in allowKeys, and allowProtected: true when the key is not a test key (no 'qa'/'test'). Blank keys are refused. Never clears all save data.",
      inputSchema: z.object({
        key: z.string().describe("Exact save-data key to delete (must also appear in allowKeys)"),
        kind: z.string().optional().describe("Save entry kind, default 'kv'"),
        confirm: z.boolean().optional().describe("Must be true to delete the entry"),
        allowKeys: z.array(z.string().describe("Exact save key allowed to be deleted")).optional().describe("Allowlist of exact save keys that may be deleted; must contain key"),
        allowProtected: z.boolean().optional().describe("Must be true to delete a key that is not a test key (no 'qa'/'test' token)"),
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
        "Change composer settings with DOM-only clicks on the composer menus: playtestMode (auto/guided/off), noQuestionsAsked (on/off), model, thinking (balanced/deep/quick). Does not switch Agent/Plan mode: Spark has no composer control for it (it uses the local /mode agent and /mode plan slash commands). dryRun opens the menu, lists options, and closes it without selecting.",
      inputSchema: z.object({
        playtestMode: z.enum(["auto", "guided", "off"]).optional().describe("Composer Playtest mode to select"),
        noQuestionsAsked: z.enum(["on", "off"]).optional().describe("Composer 'No questions asked' setting"),
        model: z.string().optional().describe("Exact model name as shown in the composer Model menu"),
        thinking: z.enum(["balanced", "deep", "quick"]).optional().describe("Thinking level in the composer Model menu"),
        dryRun: z.boolean().optional().describe("Open each menu, list options, and close it with Escape without selecting"),
      }),
      handler: async (args) =>
        runtime.setAgentMode({
          playtestMode: args.playtestMode as "auto" | "guided" | "off" | undefined,
          noQuestionsAsked: args.noQuestionsAsked as "on" | "off" | undefined,
          model: args.model as string | undefined,
          thinking: args.thinking as "balanced" | "deep" | "quick" | undefined,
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
