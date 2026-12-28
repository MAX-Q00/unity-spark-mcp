import { z } from "zod";

export interface PromptDefinition {
  name: string;
  title: string;
  description: string;
  argsSchema: z.ZodRawShape;
  render: (args: Record<string, string | undefined>) => string;
}

const PROJECT_RULES_ARG = z
  .string()
  .optional()
  .describe("Optional rules specific to your game or project (one per line), appended verbatim as 'Project rules'. Omit to use only the universal Unity Spark rules.");

const LANE_RULES = [
  "Universal Unity Spark rules:",
  "- Spark scripts are Luau (.luau), not C#.",
  "- Work in focused chunks of 1-2 tightly related systems per prompt. Never send one giant prompt.",
  "- Preserve all existing systems, scripts, assets, saved checks, and authored saves. Do not delete authored content.",
  "- Never publish to Unity Play or any other public destination without explicit approval from the human owner.",
].join("\n");

const VERIFY_RULES = [
  "Verification rules (hands-off, DOM-only):",
  "- Use spark_playtest with mode \"auto\" only. Never use mode \"live\" or inputs: they send keyboard/mouse/Pointer Lock input to the WebGL canvas.",
  "- Read results with spark_get_spark_console (or spark_get_console), spark_list_checks, spark_validate_draft, and spark_screenshot.",
  "- Require 0 Console errors and passing saved checks before the next chunk. One focused fix prompt per failure; stop after 2 identical failures.",
].join("\n");

/** Append caller-supplied project rules, if any, after the universal rules. */
function withProjectRules(lines: string[], projectRules: string | undefined): string {
  const rules = projectRules?.trim();
  const body = lines.join("\n");
  return rules ? `${body}\n\nProject rules (supplied by the caller):\n${rules}` : body;
}

export const PROMPT_DEFINITIONS: PromptDefinition[] = [
  {
    name: "spark_chunked_feature",
    title: "Chunked Spark feature",
    description: "Plan and send one focused Spark feature chunk (1-2 systems) with exact scripts, data, keybinds, acceptance checks, and non-regression rules.",
    argsSchema: {
      goal: z.string().describe("One-line goal of this chunk"),
      chunk: z.string().optional().describe("Chunk index, e.g. 1/3"),
      scripts: z.string().optional().describe("Exact .luau paths, classes, fields, methods to edit"),
      acceptance: z.string().optional().describe("Observable acceptance checks and saved checks that must pass"),
      projectRules: PROJECT_RULES_ARG,
    },
    render: (a) =>
      withProjectRules(
        [
          "Work on the open Unity Spark draft in focused chunks. Inspect first with spark_list_scripts, spark_get_script, spark_get_hierarchy, spark_list_checks, spark_get_spark_console, and spark_get_credits.",
          "",
          "Send exactly one chunk (1-2 tightly related systems) with spark_send_prompt:",
          `Chunk ${a.chunk ?? "<n>/<total>"}: ${a.goal ?? "<one-line goal>"}`,
          `Edit: ${a.scripts ?? "<Assets/... .luau paths and Class.field/method>"}`,
          "Data: <schema / fields / defaults / save keys>",
          "Keybinds: <new bind> (check existing P1/P2 binds first; do not reuse them)",
          `Done when: ${a.acceptance ?? "<observable behavior>; saved checks <names> pass; Console 0 errors."}`,
          "Preserve: all existing systems, scripts, assets, and saved checks. Do not delete authored content.",
          "Report: every script changed, and anything you could not finish.",
          "",
          LANE_RULES,
          "",
          VERIFY_RULES,
        ],
        a.projectRules,
      ),
  },
  {
    name: "spark_fix_console_errors",
    title: "Fix Spark Console errors",
    description: "Read Console and script errors, then write one focused fix prompt naming the error and script.",
    argsSchema: {
      context: z.string().optional().describe("What was just changed, if known"),
      projectRules: PROJECT_RULES_ARG,
    },
    render: (a) =>
      withProjectRules(
        [
          "1. Call spark_get_spark_console (level \"error\") and spark_validate_draft. If window.spark is unavailable, fall back to spark_get_console.",
          "2. For each distinct error, find the script and line with spark_search_scripts, and read the surrounding lines with spark_get_script (startLine/endLine).",
          `3. Send ONE focused fix prompt with spark_send_prompt that quotes the exact error text and names the script, class, and method.${a.context ? " Context: " + a.context : ""}`,
          "4. Re-read the Console. Stop after 2 identical failures or 5 minutes with no result and report.",
          "",
          LANE_RULES,
        ],
        a.projectRules,
      ),
  },
  {
    name: "spark_verify_and_cleanup",
    title: "Verify and clean up after Spark work",
    description: "Hands-off verification, then stop Play, clear only test save data, return to Edit mode, and confirm the game is back in its normal starting state.",
    argsSchema: {
      testSaveKeys: z.string().optional().describe("Comma-separated test save keys written during verification, if known"),
      projectRules: PROJECT_RULES_ARG,
    },
    render: (a) =>
      withProjectRules(
        [
          "1. spark_playtest { mode: \"auto\" }. Never mode \"live\" or inputs.",
          "2. spark_get_spark_console: 0 errors. spark_list_checks: report pass counts. spark_validate_draft.",
          "3. spark_screenshot for evidence (no canvas input).",
          "4. spark_get_app_state: if isPlaying is true, stop Play using the editor Stop button (DOM), then confirm isPlaying false.",
          `5. spark_list_save_data: identify test keys${a.testSaveKeys ? " (" + a.testSaveKeys + ")" : ""}. Remove only test keys; never delete authored saves. spark_clear_save_data wipes ALL save data and needs explicit user confirmation.`,
          "6. Confirm the editor is back in Edit mode, test-only state (debug values, cheats, temporary overrides) is gone, and timeScale is 1.",
          "7. spark_log_procedure with Console status, check counts, and screenshot paths.",
          "",
          LANE_RULES,
        ],
        a.projectRules,
      ),
  },
  {
    name: "spark_playtest_no_stall",
    title: "Playtest without stalling on prompts",
    description: "Run an automated playthrough that advances level-complete Continue/Enter prompts, dialogues, cards, and modals instead of stopping.",
    argsSchema: {
      levels: z.string().optional().describe("Level range or section to cover, e.g. 1-5 or 'all levels'"),
      projectRules: PROJECT_RULES_ARG,
    },
    render: (a) =>
      withProjectRules(
        [
          `Goal: drive the game through ${a.levels ?? "every level"} to completion without stalling on the level-complete screen, dialogues, modals, cards, or Continue/Enter prompts.`,
          "",
          "Important limitation: this MCP never sends keyboard or mouse input to the WebGL canvas (mode \"live\" and inputs are blocked with CANVAS_INPUT_BLOCKED). In-game Continue buttons and Enter presses therefore cannot be clicked from outside.",
          "Instead, ask Spark's agent (spark_send_prompt) to use or extend the project's editor-only QA runner so the GAME ITSELF advances popups:",
          "- Auto-advance every level-complete / Continue prompt, dialogue, modal, loot-compare popup, and level-up card by default during QA runs.",
          "- Verify each transition loads the next level and that movement still works on every level.",
          "- Keep the QA runner editor-only so it never leaks into published builds.",
          "Then run spark_playtest { mode: \"auto\" } and read spark_list_checks and spark_get_spark_console.",
          "",
          LANE_RULES,
          "",
          VERIFY_RULES,
        ],
        a.projectRules,
      ),
  },
  {
    name: "spark_audit_draft",
    title: "Audit a Spark draft",
    description: "Read-only audit of the open draft: state, scripts, hierarchy, assets, saved checks, Console, save data, checkpoints, credits, and publish state.",
    argsSchema: {
      draftId: z.string().optional().describe("Expected draft id, to confirm the right draft is open"),
      projectRules: PROJECT_RULES_ARG,
    },
    render: (a) =>
      withProjectRules(
        [
          `Read-only audit${a.draftId ? " of draft " + a.draftId : ""}. Do not send prompts, publish, restore checkpoints, or clear save data.`,
          "Collect: spark_status, spark_get_app_state, spark_list_scripts, spark_get_hierarchy, spark_list_library, spark_list_checks, spark_get_spark_console, spark_validate_draft, spark_list_save_data, spark_list_checkpoints, spark_get_credits, spark_get_publish_state, spark_get_agent_controls.",
          "Or read the MCP resources spark://state, spark://scripts, spark://hierarchy, spark://assets, spark://checks, spark://console, spark://save-data, spark://checkpoints, spark://credits, spark://publish-state.",
          "Report: draft id match, Console errors and warnings, saved check count, leftover test or debug values in scripts, test save keys, timeScale, and publish state.",
          "",
          LANE_RULES,
        ],
        a.projectRules,
      ),
  },
];
