# unity-spark-mcp

> Unofficial community MCP server and CLI for [Unity Spark](https://spark.unity.com) by QuSpace Studios LLC. Not affiliated with, sponsored by, or endorsed by Unity Technologies.

**Let your AI agent build in Unity Spark.** `unity-spark-mcp` connects Cursor, Claude Desktop, Claude Code, Windsurf, and other MCP hosts to your own signed-in Unity Spark browser session, so an agent can create projects, send prompts, import assets, playtest, read the Console, track credits, take screenshots, and record the session.

```bash
npx -y unity-spark-mcp serve
```

<!-- DEMO: replace this comment with the demo GIF and YouTube link once the video is published.
![unity-spark-mcp demo](./docs/demo.gif)
Watch the full build: YOUTUBE_LINK_HERE
-->

## Safety & Guardrails

- **Hands-off playtesting.** `spark_playtest` defaults to Spark's own DOM-only auto-playtest (`mode: "auto"`). `mode: "live"` and `inputs` send keyboard, mouse, or Pointer Lock input to the WebGL canvas, so they are refused with `CANVAS_INPUT_BLOCKED` unless `allowCanvasInput: true` is passed explicitly.
- **Explicit confirmation for destructive actions.** `spark_clear_save_data`, `spark_restore_checkpoint`, and `spark_delete_save_entry` refuse with `CONFIRM_REQUIRED` unless `confirm: true` is passed. `spark_delete_save_entry` also requires the exact key in `allowKeys`, plus `allowProtected: true` for keys that are not test keys. `spark_restore_save_data` has the same requirements.
- **Allowlisted approvals.** `spark_approve_action` clicks **Allow once** only when the pending card's function id or title exactly matches an entry in `allowFunctions`. Cards about deleting, removing, clearing, publishing, or purchasing are never approved, and **Always allow** is never clicked.
- **Narrow write bridge.** The `window.spark` write bridge (`src/spark/mutate-api.ts`) can reach only `changeHistory.restore` and `saveData.deleteSaveDataEntry`. Any other write is refused with `SPARK_API_BLOCKED`; the read bridge exposes getters only.
- **Safe auto-approve.** `autoApprove` only clicks short, exact action labels such as `Approve`, `Allow once`, `Run plan`, `Continue`, `Let Spark test it`, and `Let it play`. Chat text that merely mentions those words is ignored.
- **Your credentials stay yours.** It attaches to a browser you signed in to yourself, never stores passwords, and never reads cookies or tokens.
- **Publishing stays a human decision.** `spark_publish` is marked destructive and should be run only after the project owner explicitly approves publishing. Use `dryRun` to inspect the Publish dialog first.

## Why

- **42 MCP tools, 11 resources + 1 template, 5 prompts** covering the Spark loop: status, UI inspection, projects, asset import, prompts, stop, playtest, Console, credits, screenshots, recording, procedure logs, publishing to Unity Play, listing project assets, reading scripts, exporting the project, and clearing game save data.
- **Zero-flag browser launch.** `unity-spark-mcp launch` finds Chrome, Edge, or Chromium on Windows, macOS, or Linux and starts it with remote debugging and a persistent profile. `serve` and every CLI command do the same automatically when the CDP endpoint is offline.
- **Works with your own browser.** It attaches to a Chrome, Edge, or Chromium window you already signed in to, over the Chrome DevTools Protocol. It never stores passwords and never reads cookies or tokens.
- **Built for a moving beta.** Every DOM selector lives in a versioned profile with ordered fallbacks (ARIA role, text, `data-testid`, CSS), so a Spark UI change is a JSON override, not a code change.
- **Safe auto-approve.** `autoApprove` only clicks short, exact action labels such as `Approve`, `Allow once`, `Run plan`, `Continue`, `Let Spark test it`, and `Let it play`. Chat text that merely mentions those words is ignored.
- **CLI orchestrator.** Run a multi-phase build from a JSON or YAML manifest: disk-space preflight, recording, asset import, phased prompts with a credit budget, playtests, and a Markdown procedure log.
- **Recording and redaction.** Crash-safe ffmpeg screen recording on Windows, macOS, and Linux, plus `redact` to blur account details and URL bars before you publish a video.

## Requirements

- Node.js 20 or newer
- Chrome, Edge, or Chromium, signed in to Unity Spark (closed beta access required)
- `ffmpeg` on `PATH` for recording, screenshot redaction, and `unity-spark-mcp redact`

## Quickstart

1. Launch a browser for Unity Spark. No manual `--remote-debugging-port` flags are needed:

   ```bash
   npx -y unity-spark-mcp launch
   ```

   This finds an installed Chrome, Edge, or Chromium, starts it with remote debugging on port 9222 and the persistent profile `~/.unity-spark-mcp/browser-profile`, and opens https://spark.unity.com. Sign in to Unity Spark yourself the first time; the profile keeps you signed in.

   If you skip this step, `serve` and the other CLI commands auto-launch the browser when nothing is listening on the CDP endpoint. Turn that off with `--no-auto-launch` or `UNITY_SPARK_NO_AUTO_LAUNCH=1`.

   To attach to a browser you started yourself instead, launch it with remote debugging and a separate profile:

   macOS / Linux:

   ```bash
   google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.chrome-spark"
   ```

   Windows (PowerShell):

   ```powershell
   & "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="$env:USERPROFILE\.chrome-spark"
   ```

2. Check that the selector profile matches the live UI:

   ```bash
   npx -y unity-spark-mcp inspect
   ```

3. Add the server to your MCP host (below).

**Try asking your agent…**

- "Audit the open Unity Spark draft: list Console errors, saved checks, scripts, and publish state. Don't change anything."
- "Use the `spark_chunked_feature` prompt to plan one small feature chunk, then verify it with an auto-playtest."
- "Read the Console, find the script behind the first error, and send one focused fix prompt."

## MCP configuration

All examples run the published npm package through `npx`, so nothing needs to be installed globally.

### Cursor

`~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "unity-spark": {
      "command": "npx",
      "args": ["-y", "unity-spark-mcp", "serve"],
      "env": {
        "UNITY_SPARK_CDP": "http://127.0.0.1:9222"
      }
    }
  }
}
```

### Claude Desktop

`claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`, Windows: `%APPDATA%\Claude\`):

```json
{
  "mcpServers": {
    "unity-spark": {
      "command": "npx",
      "args": ["-y", "unity-spark-mcp", "serve"],
      "env": {
        "UNITY_SPARK_CDP": "http://127.0.0.1:9222"
      }
    }
  }
}
```

On Windows, if Claude Desktop cannot find `npx`, use `"command": "npx.cmd"`.

### Claude Code

```bash
claude mcp add unity-spark --env UNITY_SPARK_CDP=http://127.0.0.1:9222 -- npx -y unity-spark-mcp serve
```

### Windsurf

`~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "unity-spark": {
      "command": "npx",
      "args": ["-y", "unity-spark-mcp", "serve"],
      "env": {
        "UNITY_SPARK_CDP": "http://127.0.0.1:9222"
      }
    }
  }
}
```

### Streamable HTTP (optional)

```bash
npx -y unity-spark-mcp serve --http 3333
```

The endpoint is `http://127.0.0.1:3333/mcp` and listens on localhost only.

## MCP tools

| Tool | Purpose |
| --- | --- |
| `spark_status` | Connection state, project URL/IDs, Spark version, busy/idle, credits, Console error count, plus `offline` and `atCapacity` booleans for the Spark "You're offline" and "Unity Spark is at capacity" banners |
| `spark_inspect_ui` | Selector health check, live button/tab dump, suggested selector updates |
| `spark_list_projects` | List projects on the Home screen |
| `spark_create_project` | Create a new project |
| `spark_open_project` | Open a project by name or URL |
| `spark_import_assets` | Upload local `.glb`, `.fbx`, `.mp3`, `.wav`, `.png`, and similar files into `Assets/` |
| `spark_send_prompt` | Submit a prompt with `waitForCompletion`, `autoApprove`, `timeoutSec`, `trackCredits` |
| `spark_stop_agent` | Abort an active generation |
| `spark_playtest` | Spark auto-playtest (`mode: "auto"`, the default, DOM-only). `mode: "live"` and `inputs` drive the WebGL canvas and are refused with `CANVAS_INPUT_BLOCKED` unless `allowCanvasInput: true` is passed explicitly |
| `spark_get_console` | DOM fallback: switches to the Console tab and returns structured errors, warnings, and logs. Prefer `spark_get_spark_console` |
| `spark_get_credits` | Daily/plan credit parse, session burn history, budget warning |
| `spark_screenshot` | Viewport or full-editor capture with optional redact boxes |
| `spark_recorder_start` / `spark_recorder_stop` / `spark_recorder_status` | Crash-safe ffmpeg recorder |
| `spark_log_procedure` | Append a Markdown procedure transcript entry |
| `spark_publish` | Publish or update the project on Unity Play; optional `visibility` (`public`/`unlisted`), `touchControls`, and `dryRun`. Returns `{ published, playUrl?, statusText? }` |
| `spark_list_assets` | DOM fallback: list visible files and folders in the Project window, with optional `path` and `filter`. Prefer `spark_list_library` |
| `spark_read_script` | DOM fallback: open a script by name or path in the Script editor and return its source text. Prefer `spark_get_script` |
| `spark_export_project` | Find and trigger Spark's Export / Download project action, saving the download to `outputDir`; supports `dryRun` |
| `spark_clear_save_data` | Clear the browser-local game save data for the open project (Unity Spark logo > **Clear game save data** > **Clear**). **Irreversible.** Requires `confirm: true`, otherwise it refuses without clicking anything. If the game is in Play mode it returns an error unless `stopIfPlaying: true`, which clicks Stop first. Returns `{ cleared, stoppedPlay, clicked }` |

### Read-only `window.spark` inspection tools (new)

These call Unity Spark's in-page `window.spark` API through a read-only allowlist (`src/spark/api.ts`). They do not click, type, switch tabs, or change the draft. Mutating API methods (checkpoint restore, save-data delete, publish, play-mode toggles, `spark.input.*`) are not reachable through the bridge. If `window.spark` is missing they return `SPARK_API_UNAVAILABLE`.

| Tool | Purpose |
| --- | --- |
| `spark_get_app_state` | `app.getAppState`: editor/play state, `isPlaying`, `timeScale`, build info |
| `spark_list_scripts` | `script.list`: Luau script names, guids, faulty flag; optional `filter` |
| `spark_get_script` | **Preferred** script reader. `script.get`: source by name, `Assets/...` path, or guid, without opening the Script editor; optional `startLine`/`endLine` and `outline` (`script.outline`). Falls back to `spark_read_script` if `window.spark` is unavailable |
| `spark_search_scripts` | `script.search`: script, line, and matching text across all scripts |
| `spark_get_hierarchy` | `gameObject.getSceneObjectsSummary`, or children of `parentId`, or `query` search by name/component type |
| `spark_inspect_object` | `gameObject.get` + `component.list` for an object (`instanceId` or `name`); `component` adds that component's property values |
| `spark_list_library` | **Preferred** asset lister. `asset.children` (roots: Built-in Assets, My Assets, Built-in Logic, My Logic) or `asset.searchLibrary` with `query`. Falls back to `spark_list_assets` if `window.spark` is unavailable |
| `spark_list_checks` | `savedCheck.getAll`: saved checks with step counts; `includeSpec` returns step specs |
| `spark_validate_draft` | `gameplay.validateDraft` plus `observe.errors` script errors |
| `spark_list_save_data` | `saveData.getSaveDataEntries`: kind, key, size, value; optional `prefix`. Never deletes |
| `spark_snapshot_save_data` | Write full, untruncated game save data to a new local JSON file before a playtest. Optional `prefix`, `keys`, `outputPath`, and additional `protectedKeys`. Never overwrites a file or changes game saves |
| `spark_diff_save_data` | Compare current saves with a snapshot and return a restore plan with protected keys flagged. Ignores JSON object field order by default; use `comparison: "exact"` for an exact comparison. Never changes game saves |
| `spark_get_publish_state` | `draft.publishState` + `draft.publishActiveJobs`. Never publishes |
| `spark_list_checkpoints` | `changeHistory.list` + `changeHistory.listMarkers`. Never restores |
| `spark_get_spark_console` | **Preferred** Console reader. `observe.console`: level, message, source, repeat count, without switching tabs; optional `level` filter. Falls back to `spark_get_console` if `window.spark` is unavailable |
| `spark_get_agent_controls` | DOM snapshot of composer controls (Playtest mode, No questions asked, Model/thinking, Layout), busy state, visible approval/continue buttons, composer file-input count |

### Mutating controls (new)

| Tool | Purpose and safety guards |
| --- | --- |
| `spark_approve_action` | Answers a pending Spark approval card (buttons **Deny**, **Allow once**, **Always allow**; card title `Allow <label>?`). `action: "allow_once"` (default) clicks **Allow once**/**Approve** only when the card's `functionId` (read from the React fiber) or title exactly matches an entry in `allowFunctions` (required). Cards whose function or title mentions delete/remove/destroy/clear/publish/purchase are never approved. `action: "deny"` clicks **Deny**. **Always allow** is never clicked. `dryRun` reports without clicking. Errors: `INVALID_ARGUMENT`, `APPROVAL_NOT_ALLOWED`, `NOT_FOUND`, `SELECTOR_NOT_FOUND`. |
| `spark_restore_checkpoint` | Restores the draft to a Change History `position` via `window.spark.changeHistory.restore(position)`. **Destructive.** Requires `confirm: true` (`CONFIRM_REQUIRED` otherwise, before touching the page). Refuses while in Play mode and positions beyond the current head. Returns head before/after. |
| `spark_delete_save_entry` | Deletes ONE save-data entry via `window.spark.saveData.deleteSaveDataEntry(kind, key)` (`kind` defaults to `kv`). **Destructive.** Requires `confirm: true`, the exact `key` listed in `allowKeys`, and `allowProtected: true` when the key is not a test key (no `qa`/`test` token). Blank keys are refused. Returns `NOT_FOUND` if the entry does not exist. Never clears all save data. |
| `spark_restore_save_data` | **Destructive.** Remove selected entries created after a snapshot through the same guarded path as `spark_delete_save_entry`, after writing a local backup. Requires `confirm: true`, `allowKeys`, and `allowProtected: true` for protected keys. Refuses in Play mode or another project. Changed or removed values must be restored separately with user approval |
| `spark_set_agent_mode` | DOM-only clicks on the composer menus: `playtestMode` (`auto`/`guided`/`off`), `noQuestionsAsked` (`on`/`off`), `model`, `thinking` (`balanced`/`deep`/`quick`). Menu items are `menuitemradio`. `dryRun` opens the menu, lists options, and closes it with Escape without selecting. It does not switch Agent/Plan mode: Spark has no composer control for that and uses the local `/mode agent` / `/mode plan` slash commands. Never sends canvas input. |

The write bridge (`src/spark/mutate-api.ts`) can reach only `changeHistory.restore` and `saveData.deleteSaveDataEntry`; any other write is refused with `SPARK_API_BLOCKED`.

### Save snapshots around playtests

1. Stop the game and call `spark_snapshot_save_data`. Keep the returned `snapshotPath`.
2. Run the playtest and stop the game.
3. Call `spark_diff_save_data` with that path. Entries are identified by both `kind` and `key`. JSON objects and arrays stored as strings are compared by content, ignoring object field order and whitespace; array element order still matters. Plain text is compared exactly.
4. Review `restorePlan`. After the user approves, `spark_restore_save_data` can remove selected newly added entries. Values that must be written back are listed with `method: "manual"`, because this server's write bridge cannot write save values. Run the diff again to verify.

Default snapshots are stored in `save-snapshots/` under the state directory (`UNITY_SPARK_STATE_DIR`, default `~/.unity-spark-mcp`). Relative snapshot paths resolve there; absolute paths are also accepted. Snapshot files contain full save values, so keep them out of shared repositories. Every non-test key is flagged as protected, matching `spark_delete_save_entry`.

## MCP resources

Read-only JSON snapshots (`resources/list`, `resources/read`):

| Resource | Contents |
| --- | --- |
| `spark://state` | `spark_status` plus app state |
| `spark://console` | Console entries via `observe.console` (falls back to the Console tab reader) |
| `spark://credits` | Credit balance, warning, session history |
| `spark://scripts` | Luau script list |
| `spark://script/{name}` | Template: one script's source by name or guid |
| `spark://hierarchy` | Scene root summary |
| `spark://assets` | Asset library roots |
| `spark://checks` | Saved checks |
| `spark://save-data` | Save data entries |
| `spark://checkpoints` | Change History entries and markers |
| `spark://publish-state` | Unity Play / Playground publish state |
| `spark://agent-controls` | Composer controls and pending approvals |

If the live read fails, the resource body is the structured error envelope.

## MCP prompts

| Prompt | Purpose |
| --- | --- |
| `spark_chunked_feature` | One focused feature chunk with scripts, acceptance checks, and universal Spark rules (`goal`, `chunk`, `scripts`, `acceptance`, optional `projectRules`) |
| `spark_fix_console_errors` | Read Console/script errors, locate them, send one focused fix prompt (optional `context`, `projectRules`) |
| `spark_verify_and_cleanup` | Auto-playtest verification, stop Play, remove only test save keys, return to Edit mode, confirm normal starting state (optional `testSaveKeys`, `projectRules`) |
| `spark_playtest_no_stall` | Playthrough that advances Continue/Enter, dialogue, card, and modal prompts via the game's editor-only QA runner (optional `levels`, `projectRules`) |
| `spark_audit_draft` | Read-only audit checklist for the open draft (optional `draftId`, `projectRules`) |

Every prompt includes only universal Unity Spark rules (Luau scripts, DOM-only verification, chunked work, preserving authored content, no publishing without the owner's approval). Pass your own game-specific rules in the optional `projectRules` argument; they are appended under **Project rules**.

## Tool annotations and errors

Every tool is registered with `title` and the four MCP annotation hints (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`). Read-only inspection tools set `readOnlyHint: true`. Six tools set `destructiveHint: true`: `spark_publish`, `spark_clear_save_data`, `spark_approve_action`, `spark_restore_checkpoint`, `spark_delete_save_entry`, and `spark_restore_save_data`. `spark_publish` also sets `openWorldHint: true`.

Tool errors return `isError: true` with this envelope:

```json
{ "error": { "code": "CANVAS_INPUT_BLOCKED", "message": "...", "details": {} } }
```

Codes: `NOT_CONNECTED`, `AUTH_REQUIRED`, `AGENT_BUSY`, `TIMEOUT`, `SELECTOR_NOT_FOUND`, `CANVAS_INPUT_BLOCKED`, `INVALID_ARGUMENT`, `CONFIRM_REQUIRED`, `NOT_FOUND`, `SPARK_API_UNAVAILABLE`, `SPARK_API_BLOCKED`, `SPARK_API_ERROR`, `DISK_SPACE`, `CREDIT_BUDGET`, `UNKNOWN_TOOL`, `PUBLISH_NOT_APPROVED`, `APPROVAL_NOT_ALLOWED`, `INTERNAL_ERROR`. Legacy internal codes map to these (`BROWSER_CONNECTION` to `NOT_CONNECTED`, `SELECTOR_MISS` to `SELECTOR_NOT_FOUND`). Note: the envelope changed from `{ "error": "message" }` to `{ "error": { "code", "message" } }`.

## CLI

```bash
npx -y unity-spark-mcp launch
npx -y unity-spark-mcp serve
npx -y unity-spark-mcp inspect
npx -y unity-spark-mcp status
npx -y unity-spark-mcp prompt "Add five floating platforms the player can jump between."
npx -y unity-spark-mcp prompt ./prompts/blockout.md --auto-approve
npx -y unity-spark-mcp import ./assets/hero.glb ./assets/theme.mp3
npx -y unity-spark-mcp run ./examples/spark-pipeline.json
npx -y unity-spark-mcp record start
npx -y unity-spark-mcp record stop
npx -y unity-spark-mcp redact ./examples/redact-manifest.json
npx -y unity-spark-mcp publish --dry-run
npx -y unity-spark-mcp publish --visibility unlisted --touch-controls true
npx -y unity-spark-mcp list-assets --path Assets/Scripts --filter luau
npx -y unity-spark-mcp read-script Assets/Scripts/Player.luau --raw
npx -y unity-spark-mcp export --dry-run
npx -y unity-spark-mcp export --output ./exports
npx -y unity-spark-mcp clear-save --confirm
npx -y unity-spark-mcp clear-save --confirm --stop-if-playing
```

`publish --dry-run` and `export --dry-run` open the relevant dialog or menu, report the controls and the button that would be clicked, then close it without publishing or downloading.

`clear-save` refuses to do anything unless `--confirm` is passed. Clearing game save data is **irreversible**: it deletes only the save data your game stored in this browser for this project (scene, scripts, assets, and history are untouched), and it cannot be undone. The game must not be running, because **Clear game save data** is unavailable in Play mode; add `--stop-if-playing` to click Stop first. The `sparkMenu`, `clearSaveData`, and `clearSaveConfirm` selectors are docs-based, pending live verification, and safe auto-approve never clicks them.

Global flags:

| Flag | Default | Purpose |
| --- | --- | --- |
| `--cdp <url>` | `http://127.0.0.1:9222` | CDP endpoint of your signed-in browser |
| `--profile <dir>` | none | Launch a persistent local Chromium profile instead of CDP |
| `--selectors <path>` | bundled profile | Override the selector profile |
| `--spark-url <url>` | `https://spark.unity.com` | Unity Spark base URL |
| `--no-auto-launch` | auto-launch on | Do not start a browser automatically when the CDP endpoint is offline |

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `UNITY_SPARK_CDP` | `http://127.0.0.1:9222` | CDP endpoint |
| `UNITY_SPARK_PROFILE` | none | Persistent Chromium profile directory |
| `UNITY_SPARK_SELECTORS_PATH` | bundled profile | Selector override JSON |
| `UNITY_SPARK_URL` | `https://spark.unity.com` | Unity Spark base URL |
| `UNITY_SPARK_STATE_DIR` | `~/.unity-spark-mcp` | Local state directory |
| `UNITY_SPARK_RECORDING_DIR` | `./recordings` | Recording output directory |
| `UNITY_SPARK_PROCEDURE_LOG` | `./procedure_log.md` | Procedure log path |
| `UNITY_SPARK_MIN_DISK_BYTES` | 2 GiB | Free-space preflight threshold |
| `UNITY_SPARK_CREDIT_WARN` | `500` | Credit warning threshold |
| `UNITY_SPARK_HEADLESS` | unset | Set to `1` to launch the persistent profile headless |
| `UNITY_SPARK_NO_AUTO_LAUNCH` | unset | Set to `1` to disable automatic browser launch when CDP is offline |
| `UNITY_SPARK_BROWSER_PROFILE` | `~/.unity-spark-mcp/browser-profile` | Profile directory used by `launch` and auto-launch |
| `UNITY_SPARK_BROWSER_PATH` | unset | Explicit Chrome/Edge/Chromium executable for `launch` and auto-launch |
| `UNITY_SPARK_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, or `error` (logs go to stderr) |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg binary |

## Selector overrides for Spark beta updates

All DOM/ARIA/Playwright selectors live in [`src/selectors/profiles/default.json`](src/selectors/profiles/default.json). Each UI target has an ordered fallback chain:

1. ARIA role/label
2. text regex
3. `data-testid`
4. CSS fallback

Strict guards keep transcript text from matching action buttons: visibility, bounding box, short-label length, exact labels, and transcript exclusion.

When Unity ships a UI change:

```bash
npx -y unity-spark-mcp inspect
```

Copy the missing targets into an override file and pass it back:

```bash
npx -y unity-spark-mcp --selectors ./examples/selectors.override.json inspect
```

See [`examples/selectors.override.json`](examples/selectors.override.json).

## Pipeline manifest

[`examples/spark-pipeline.json`](examples/spark-pipeline.json) runs:

1. Disk-space preflight
2. ffmpeg recording
3. Asset import
4. Phased prompts with credit budget cap, auto-approve, auto-playtest, and viewport preview beats
5. `procedure_log.md`
6. Recording stop

YAML manifests are also accepted.

## Recording and privacy

The recorder supports:

- Windows `gdigrab` with `h264_nvenc` or `libx264`
- macOS `avfoundation`
- Linux `x11grab`
- custom monitor offset/resolution
- MKV segmenting
- disk-space preflight so a low-space drive is never filled

`unity-spark-mcp redact` blurs configured bounding boxes (account emails, org IDs, URL bars) from a recording manifest.

## Browser session safety

- Connects to your signed-in Chromium over CDP, or launches a persistent local profile.
- Never stores passwords.
- Never scrapes cookies or tokens.
- Dismisses non-blocking tooltips with `Escape` / dismiss controls before composer typing.
- Multi-line prompts use `Shift+Enter`.

## Troubleshooting

| Error code | What it means | Fix |
| --- | --- | --- |
| `NOT_CONNECTED` | No browser is reachable on the CDP endpoint. | Run `npx -y unity-spark-mcp launch`, or start Chrome/Edge with `--remote-debugging-port=9222`, and check `UNITY_SPARK_CDP` (default `http://127.0.0.1:9222`). |
| `AUTH_REQUIRED` | The browser is connected, but Unity Spark is not signed in. | Sign in to Unity Spark yourself in that browser window, then retry. The server never signs in for you. |
| `SPARK_API_UNAVAILABLE` | The open page does not expose `window.spark` (not on an editor draft, or the Spark UI changed). | Open the project in the Spark editor, then retry. For Console, scripts, and assets, use the DOM fallbacks `spark_get_console`, `spark_read_script`, and `spark_list_assets`. |
| `SELECTOR_NOT_FOUND` | A Spark UI control was not found, usually after a Spark UI update. | Run `npx -y unity-spark-mcp inspect`, copy the missing targets into an override file, and pass `--selectors <file>` or set `UNITY_SPARK_SELECTORS_PATH`. |
| `CANVAS_INPUT_BLOCKED` | `spark_playtest` was called with `mode: "live"` or `inputs`, which drive the WebGL canvas. | Use `mode: "auto"` (the default). Pass `allowCanvasInput: true` only if the user explicitly wants canvas input. |

No `playwright install` browser download is needed. The server attaches to your existing Chrome, Edge, or Chromium over CDP, or launches an installed browser; it does not use Playwright's bundled browsers.

## Development

```bash
git clone https://github.com/MAX-Q00/unity-spark-mcp.git
cd unity-spark-mcp
npm install
npm run typecheck
npm test
npm run build
node dist/cli.js --help
```

Unit tests mock the Playwright page, so CI does not need a live Unity Spark session.

## License

MIT License — © 2026 QuSpace Studios LLC. See [LICENSE](LICENSE).
