import type { McpToolName } from "./tools.js";

export interface ToolAnnotationsSpec {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

const ro = (title: string): ToolAnnotationsSpec => ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
const add = (title: string, idempotent = false): ToolAnnotationsSpec => ({ title, readOnlyHint: false, destructiveHint: false, idempotentHint: idempotent, openWorldHint: false });
const destructive = (title: string): ToolAnnotationsSpec => ({ title, readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });

/**
 * MCP tool annotations for every registered tool. readOnlyHint tools never click
 * or type; tools that write local files (screenshots, logs, recordings) are not
 * marked read-only. destructiveHint marks tools that can overwrite or delete
 * project, save, or published state.
 */
export const TOOL_ANNOTATIONS: Record<McpToolName, ToolAnnotationsSpec> = {
  spark_status: ro("Spark status"),
  spark_inspect_ui: ro("Inspect Spark UI selectors"),
  spark_list_projects: ro("List Spark projects"),
  spark_create_project: add("Create Spark project"),
  spark_open_project: add("Open Spark project", true),
  spark_import_assets: add("Import asset files"),
  spark_send_prompt: add("Send prompt to Spark agent"),
  spark_stop_agent: add("Stop Spark agent", true),
  spark_playtest: add("Playtest (auto by default)"),
  spark_get_console: ro("Read Console"),
  spark_get_credits: ro("Read credits"),
  spark_screenshot: add("Capture screenshot"),
  spark_recorder_start: add("Start screen recording"),
  spark_recorder_stop: add("Stop screen recording", true),
  spark_recorder_status: ro("Screen recorder status"),
  spark_log_procedure: add("Append procedure log entry"),
  spark_publish: { title: "Publish to Unity Play (gated)", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  spark_list_assets: ro("List Project window assets"),
  spark_read_script: ro("Read script via Script editor"),
  spark_export_project: add("Export project download"),
  spark_clear_save_data: destructive("Clear all game save data"),
  spark_get_app_state: ro("Get Spark app state"),
  spark_list_scripts: ro("List Luau scripts"),
  spark_get_script: ro("Read Luau script source"),
  spark_search_scripts: ro("Search Luau scripts"),
  spark_get_hierarchy: ro("Get scene hierarchy"),
  spark_inspect_object: ro("Inspect GameObject and components"),
  spark_list_library: ro("List asset library"),
  spark_list_checks: ro("List saved checks"),
  spark_validate_draft: ro("Validate draft and script errors"),
  spark_list_save_data: ro("List game save data entries"),
  spark_snapshot_save_data: add("Snapshot game save data"),
  spark_diff_save_data: ro("Compare game save data with a snapshot"),
  spark_restore_save_data: destructive("Remove game save entries added after a snapshot"),
  spark_get_publish_state: ro("Get publish state"),
  spark_list_checkpoints: ro("List change history and markers"),
  spark_get_spark_console: ro("Read Console via window.spark"),
  spark_get_agent_controls: ro("Read agent controls and pending approvals"),
  spark_approve_action: { title: "Approve or deny a Spark approval card", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  spark_restore_checkpoint: destructive("Restore a Change History checkpoint"),
  spark_delete_save_entry: destructive("Delete one game save-data entry"),
  spark_set_agent_mode: add("Set composer agent settings", true),
};
