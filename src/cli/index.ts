import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Command } from "commander";
import { launchBrowser, parseCdpEndpoint } from "../browser/launcher.js";
import { loadRuntimeConfig, type RuntimeConfigInput } from "../config.js";
import { errorMessage } from "../errors.js";
import { serveHttp } from "../mcp/http.js";
import { createSparkRuntime, serveStdio } from "../mcp/server.js";
import { loadManifest } from "../pipeline/manifest.js";
import { runPipeline } from "../pipeline/runner.js";
import { loadRedactManifest, redactRecording } from "../video/redact.js";
import { PACKAGE_VERSION } from "../version.js";

interface GlobalOpts {
  cdp?: string;
  profile?: string;
  selectors?: string;
  sparkUrl?: string;
  autoLaunch?: boolean;
}

function runtimeInput(opts: GlobalOpts): RuntimeConfigInput {
  return {
    cdpEndpoint: opts.cdp,
    profileDir: opts.profile,
    selectorsPath: opts.selectors,
    sparkUrl: opts.sparkUrl,
    autoLaunch: opts.autoLaunch,
  };
}

async function readPromptArg(value: string): Promise<string> {
  const path = resolve(value);
  try {
    return await readFile(path, "utf8");
  } catch {
    return value;
  }
}

function parseOptionalBool(value: string | undefined): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no", "off"].includes(normalized)) {
    return false;
  }
  throw new Error(`Expected true or false, got "${value}"`);
}

function print(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export async function runCli(argv = process.argv): Promise<void> {
  const program = new Command();
  program
    .name("unity-spark-mcp")
    .description("Unity Spark MCP server and CLI build orchestrator by QuSpace Studios LLC")
    .version(PACKAGE_VERSION)
    .option("--cdp <url>", "Chrome DevTools Protocol endpoint", "http://127.0.0.1:9222")
    .option("--profile <dir>", "Launch a persistent Chromium profile instead of CDP")
    .option("--selectors <path>", "Override selector profile JSON")
    .option("--spark-url <url>", "Unity Spark base URL", "https://spark.unity.com");

  program.option(
    "--no-auto-launch",
    "Do not auto-launch Chrome/Edge/Chromium when the CDP endpoint is offline (or set UNITY_SPARK_NO_AUTO_LAUNCH=1)",
  );

  program
    .command("serve")
    .description("Start the MCP server (stdio by default)")
    .option("--http <port>", "Also or instead serve Streamable HTTP on this port")
    .action(async (opts: { http?: string }, command: Command) => {
      const globals = command.parent?.opts<GlobalOpts>() ?? {};
      if (opts.http) {
        const runtime = createSparkRuntime(runtimeInput(globals));
        await serveHttp(runtime, Number.parseInt(opts.http, 10));
        return;
      }
      await serveStdio(runtimeInput(globals));
    });

  program
    .command("launch")
    .description("Launch Chrome, Edge, or Chromium with remote debugging and a persistent profile, opening Unity Spark")
    .option("--port <port>", "Remote debugging port (defaults to the port in --cdp)")
    .option("--browser <kind>", "Prefer chrome, edge, or chromium")
    .option("--browser-path <path>", "Explicit browser executable path")
    .option("--browser-profile <dir>", "Persistent browser profile directory", undefined)
    .option("--timeout <sec>", "Seconds to wait for CDP to come online", "30")
    .action(
      async (
        opts: { port?: string; browser?: string; browserPath?: string; browserProfile?: string; timeout?: string },
        command: Command,
      ) => {
        const globals = command.parent?.opts<GlobalOpts>() ?? {};
        const config = loadRuntimeConfig(runtimeInput(globals));
        const port = opts.port ? Number.parseInt(opts.port, 10) : parseCdpEndpoint(config.cdpEndpoint).port;
        const prefer =
          opts.browser === "chrome" || opts.browser === "edge" || opts.browser === "chromium" ? opts.browser : undefined;
        print(
          await launchBrowser({
            port,
            profileDir: opts.browserProfile ?? config.browserProfileDir,
            url: config.sparkUrl,
            browserPath: opts.browserPath,
            prefer,
            headless: config.headless,
            waitTimeoutMs: Number.parseInt(opts.timeout ?? "30", 10) * 1000,
          }),
        );
      },
    );

  program
    .command("publish")
    .description("Publish or update the open project on Unity Play")
    .option("--visibility <visibility>", "public or unlisted")
    .option("--touch-controls <bool>", "Enable or disable touch controls (true/false)")
    .option("--dry-run", "Open and inspect the Publish dialog without publishing", false)
    .option("--timeout <sec>", "Seconds to wait for publishing to finish", "180")
    .action(
      async (
        opts: { visibility?: string; touchControls?: string; dryRun?: boolean; timeout?: string },
        command: Command,
      ) => {
        if (opts.visibility && opts.visibility !== "public" && opts.visibility !== "unlisted") {
          throw new Error("--visibility must be public or unlisted");
        }
        const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
        try {
          print(
            await runtime.publish({
              visibility: opts.visibility as "public" | "unlisted" | undefined,
              touchControls: parseOptionalBool(opts.touchControls),
              dryRun: Boolean(opts.dryRun),
              timeoutSec: Number.parseInt(opts.timeout ?? "180", 10),
            }),
          );
        } finally {
          await runtime.close();
        }
      },
    );

  program
    .command("list-assets")
    .description("List visible files and folders in the Spark Project window")
    .option("--path <path>", "Folder path to list, e.g. Assets/Scripts")
    .option("--filter <pattern>", "Filter entries by name (substring or regex)")
    .action(async (opts: { path?: string; filter?: string }, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        print(await runtime.listAssets({ path: opts.path, filter: opts.filter }));
      } finally {
        await runtime.close();
      }
    });

  program
    .command("read-script")
    .description("Open a script from the Project window and print its source")
    .argument("<path>", "Script name or path, e.g. Assets/Scripts/Player.luau")
    .option("--raw", "Print only the source text instead of JSON", false)
    .action(async (path: string, opts: { raw?: boolean }, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        const result = await runtime.readScript({ path });
        if (opts.raw && result.source !== undefined) {
          process.stdout.write(result.source.endsWith("\n") ? result.source : result.source + "\n");
        } else {
          print(result);
        }
        if (!result.found) {
          process.exitCode = 2;
        }
      } finally {
        await runtime.close();
      }
    });

  program
    .command("export")
    .description("Trigger Spark's Export / Download project action")
    .option("--output <dir>", "Directory to save the downloaded project")
    .option("--dry-run", "Report the export action without triggering a download", false)
    .option("--timeout <sec>", "Seconds to wait for the download", "120")
    .action(async (opts: { output?: string; dryRun?: boolean; timeout?: string }, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        print(
          await runtime.exportProject({
            outputDir: opts.output,
            dryRun: Boolean(opts.dryRun),
            timeoutSec: Number.parseInt(opts.timeout ?? "120", 10),
          }),
        );
      } finally {
        await runtime.close();
      }
    });

  program
    .command("clear-save")
    .description("Clear the browser-local game save data for the open project (irreversible; requires --confirm)")
    .option("--confirm", "Confirm the irreversible clearing of game save data", false)
    .option("--stop-if-playing", "Stop Play mode first if the game is running", false)
    .action(async (opts: { confirm?: boolean; stopIfPlaying?: boolean }, command: Command) => {
      if (!opts.confirm) {
        throw new Error(
          "Refusing to clear game save data: pass --confirm. Clearing game save data is irreversible and deletes the browser-local save data for this project.",
        );
      }
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        print(await runtime.clearSaveData({ confirm: true, stopIfPlaying: Boolean(opts.stopIfPlaying) }));
      } finally {
        await runtime.close();
      }
    });

  program
    .command("inspect")
    .description("Run selector health check against the live CDP browser")
    .action(async (_opts: unknown, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        print(await runtime.inspect());
      } finally {
        await runtime.close();
      }
    });

  program
    .command("status")
    .description("Print active project, Spark state, and credit balance")
    .action(async (_opts: unknown, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        print(await runtime.status());
      } finally {
        await runtime.close();
      }
    });

  program
    .command("prompt")
    .description("Send one prompt and print progress/credit delta")
    .argument("<file-or-text>", "Prompt text or path to a prompt file")
    .option("--auto-approve", "Auto-click Approve / Continue / Let Spark test it", false)
    .option("--timeout <sec>", "Completion timeout in seconds", "180")
    .option("--no-wait", "Return immediately after submit")
    .action(async (fileOrText: string, opts: { autoApprove?: boolean; timeout?: string; wait?: boolean }, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        const prompt = await readPromptArg(fileOrText);
        print(
          await runtime.sendPrompt(prompt, {
            autoApprove: Boolean(opts.autoApprove),
            timeoutSec: Number.parseInt(opts.timeout ?? "180", 10),
            waitForCompletion: opts.wait !== false,
            trackCredits: true,
          }),
        );
      } finally {
        await runtime.close();
      }
    });

  program
    .command("import")
    .description("Import assets into the open Spark project")
    .argument("<files...>", "Local asset files")
    .action(async (files: string[], _opts: unknown, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        print(await runtime.importAssets(files.map((file) => resolve(file))));
      } finally {
        await runtime.close();
      }
    });

  program
    .command("run")
    .description("Execute a multi-phase build pipeline from a YAML or JSON manifest")
    .argument("<manifest>", "Path to spark-pipeline.json or YAML")
    .action(async (manifestPath: string, _opts: unknown, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.opts<GlobalOpts>() ?? {}));
      try {
        const manifest = await loadManifest(resolve(manifestPath));
        print(await runPipeline(runtime, manifest));
      } finally {
        await runtime.close();
      }
    });

  const record = program.command("record").description("Standalone crash-safe recording control");
  record
    .command("start")
    .description("Start ffmpeg screen recording")
    .action(async (_opts: unknown, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.parent?.opts<GlobalOpts>() ?? {}));
      print(await runtime.recorder.start());
    });
  record
    .command("stop")
    .description("Stop ffmpeg screen recording")
    .action(async (_opts: unknown, command: Command) => {
      const runtime = createSparkRuntime(runtimeInput(command.parent?.parent?.opts<GlobalOpts>() ?? {}));
      print(await runtime.recorder.stop());
    });

  program
    .command("redact")
    .description("Blur configured bounding boxes in a recording using a redact manifest")
    .argument("<manifest>", "JSON redact manifest")
    .action(async (manifestPath: string) => {
      const manifest = await loadRedactManifest(resolve(manifestPath));
      print(await redactRecording(manifest));
    });

  program.exitOverride();
  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error) {
      const code = String((error as { code?: string }).code ?? "");
      const exitCode = "exitCode" in error ? Number((error as { exitCode?: number }).exitCode) : 1;
      if (code === "commander.helpDisplayed" || code === "commander.help" || code === "commander.version" || exitCode === 0) {
        return;
      }
    }
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}

const isDirectRun = (() => {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return entry.endsWith("cli.js") || entry.endsWith("cli.cjs") || entry.endsWith("cli.ts") || entry.includes("unity-spark-mcp");
})();

if (isDirectRun) {
  void runCli();
}

export { loadRuntimeConfig };
