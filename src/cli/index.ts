import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Command } from "commander";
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
}

function runtimeInput(opts: GlobalOpts): RuntimeConfigInput {
  return {
    cdpEndpoint: opts.cdp,
    profileDir: opts.profile,
    selectorsPath: opts.selectors,
    sparkUrl: opts.sparkUrl,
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
