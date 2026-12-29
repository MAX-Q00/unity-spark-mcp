# Changelog

## Unreleased

### Added

- `spark_snapshot_save_data` stores full game save data in a new local file without overwriting existing snapshots.
- `spark_diff_save_data` compares current saves with a snapshot, ignores JSON object field order, flags protected keys, and returns a restore plan.
- `spark_restore_save_data` removes selected entries created after a snapshot through the existing confirmed and allowlisted deletion path, after creating a backup.

The server now exposes 42 MCP tools, 11 resources + 1 template, and 5 prompts.

## 0.3.0 - 2026-12-28

### Added

- 14 read-only inspection tools backed by Unity Spark's `window.spark` API: `spark_get_app_state`, `spark_list_scripts`, `spark_get_script`, `spark_search_scripts`, `spark_get_hierarchy`, `spark_inspect_object`, `spark_list_library`, `spark_list_checks`, `spark_validate_draft`, `spark_list_save_data`, `spark_get_publish_state`, `spark_list_checkpoints`, `spark_get_spark_console`, `spark_get_agent_controls`.
- 4 guarded mutating controls: `spark_approve_action` (allowlist `allowFunctions`, never **Always allow**, never delete-type approvals, deny path), `spark_restore_checkpoint` (`confirm: true`), `spark_delete_save_entry` (`confirm: true` + `allowKeys` + `allowProtected` for non-test keys), and `spark_set_agent_mode` (DOM-only composer menus, `dryRun`). New error code `APPROVAL_NOT_ALLOWED`.
- MCP resources (`spark://state`, `spark://console`, `spark://credits`, `spark://scripts`, `spark://hierarchy`, `spark://assets`, `spark://checks`, `spark://save-data`, `spark://checkpoints`, `spark://publish-state`, `spark://agent-controls`) and the `spark://script/{name}` template.
- MCP prompts: `spark_chunked_feature`, `spark_fix_console_errors`, `spark_verify_and_cleanup`, `spark_playtest_no_stall`, `spark_audit_draft`. Each accepts an optional `projectRules` argument for game-specific rules.
- `title` and annotation hints (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) on every tool.
- Descriptions on every tool parameter.

The server now exposes 39 MCP tools, 11 resources + 1 template, and 5 prompts.

### Changed

- **Breaking:** tool errors now return a structured `{ "error": { "code", "message", "details"? } }` envelope instead of `{ "error": "message" }`.
- `spark_playtest` refuses `mode: "live"` and `inputs` with `CANVAS_INPUT_BLOCKED` unless `allowCanvasInput: true`.
- Bundled prompts now contain only universal Unity Spark rules; game-specific rules are passed through `projectRules`.
- `spark_set_agent_mode` no longer accepts the no-op `agentMode` parameter (Spark switches Agent/Plan mode with local `/mode` slash commands, which this tool does not type).
- Tool descriptions distinguish the `window.spark` tools (`spark_get_spark_console`, `spark_get_script`, `spark_list_library`) from their DOM fallbacks (`spark_get_console`, `spark_read_script`, `spark_list_assets`).
- README: current tool counts, full `destructiveHint: true` list, `Safety & Guardrails`, `Troubleshooting`, and example prompts.

## 0.2.1

- Added `spark_clear_save_data` / `clear-save` and Spark 0.2.0 banner detection.

## Copyright

© 2026 QuSpace Studios LLC. All rights reserved.
