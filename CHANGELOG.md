# Changelog

## Unreleased (branch feat/mcp-spec-and-spark-coverage)

- Added guarded mutating controls: `spark_approve_action` (allowlist `allowFunctions`, never Always allow, never delete-type approvals, deny path), `spark_restore_checkpoint` (`confirm: true`), `spark_delete_save_entry` (`confirm: true` + `allowKeys` + `allowProtected` for non-test keys), and `spark_set_agent_mode` (DOM-only composer menus, `dryRun`). Added error code `APPROVAL_NOT_ALLOWED`.

- Added 14 read-only inspection tools backed by Unity Spark's `window.spark` API: `spark_get_app_state`, `spark_list_scripts`, `spark_get_script`, `spark_search_scripts`, `spark_get_hierarchy`, `spark_inspect_object`, `spark_list_library`, `spark_list_checks`, `spark_validate_draft`, `spark_list_save_data`, `spark_get_publish_state`, `spark_list_checkpoints`, `spark_get_spark_console`, `spark_get_agent_controls`.
- Added MCP resources (`spark://state`, `spark://console`, `spark://credits`, `spark://scripts`, `spark://hierarchy`, `spark://assets`, `spark://checks`, `spark://save-data`, `spark://checkpoints`, `spark://publish-state`, `spark://agent-controls`) and the `spark://script/{name}` template.
- Added MCP prompts: `spark_chunked_feature`, `spark_fix_console_errors`, `spark_verify_and_cleanup`, `spark_playtest_no_stall`, `spark_audit_draft`.
- Added `title` and annotation hints to every tool.
- Tool errors now return a structured `{ error: { code, message, details? } }` envelope.
- `spark_playtest` refuses `mode: "live"` and `inputs` with `CANVAS_INPUT_BLOCKED` unless `allowCanvasInput: true`.

## Copyright

© 2026 QuSpace Studios LLC. All rights reserved.
