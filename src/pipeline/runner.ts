import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { CreditBudgetError } from "../errors.js";
import { log } from "../logger.js";
import { assertCreditBudget, collectAssetFiles, SparkRuntime } from "../spark/runtime.js";
import { assertDiskSpace } from "../video/disk.js";
import type { PipelineManifest } from "./manifest.js";

export interface PipelineResult {
  name: string;
  phases: Array<Record<string, unknown>>;
  creditsBurned: number;
  recordingFiles?: string[];
  procedureLog: string;
}

export async function runPipeline(runtime: SparkRuntime, manifest: PipelineManifest): Promise<PipelineResult> {
  const recordingDir = manifest.recordingDir ?? runtime.config.recordingDir;
  await mkdir(recordingDir, { recursive: true });
  await mkdir(runtime.config.stateDir, { recursive: true });
  await assertDiskSpace(recordingDir, runtime.config.minFreeBytes);

  if (manifest.record !== false) {
    await runtime.recorder.start();
  }

  await runtime.ensureReady();
  if (manifest.projectName) {
    try {
      await runtime.openProject(manifest.projectName);
    } catch {
      await runtime.createProject(manifest.projectName);
    }
  }

  const assetPaths = [
    ...(manifest.assets ?? []),
    ...(manifest.assetsDir ? await collectAssetFiles(manifest.assetsDir) : []),
  ];
  if (assetPaths.length > 0) {
    await runtime.importAssets(assetPaths);
    await runtime.logProcedure({
      phase: "import-assets",
      notes: `Imported ${assetPaths.length} file(s)`,
      recordingFile: runtime.recorder.status().outputPattern,
    });
  }

  if (manifest.brief) {
    await runtime.sendPrompt(manifest.brief, {
      waitForCompletion: true,
      autoApprove: true,
      trackCredits: true,
      timeoutSec: 240,
    });
  }

  const startCredits = (await runtime.getCredits()) as { credits?: { remaining?: number } };
  const startRemaining = startCredits.credits?.remaining;
  const phaseResults: Array<Record<string, unknown>> = [];
  let burned = 0;

  for (let index = 0; index < manifest.phases.length; index += 1) {
    const phase = manifest.phases[index];
    if (!phase) {
      continue;
    }
    log.info("Running pipeline phase", { phase: phase.name });
    const promptResult = await runtime.sendPrompt(phase.prompt, {
      waitForCompletion: phase.waitForCompletion ?? true,
      autoApprove: phase.autoApprove ?? true,
      timeoutSec: phase.timeoutSec ?? 240,
      trackCredits: true,
    });
    const delta = promptResult.creditDelta as { burned?: number } | undefined;
    burned += delta?.burned ?? 0;
    try {
      assertCreditBudget(burned, manifest.creditBudget);
    } catch (error) {
      await runtime.stopAgent();
      throw error instanceof CreditBudgetError ? error : error;
    }

    let playtestResult: Record<string, unknown> | undefined;
    if (phase.playtest) {
      playtestResult = await runtime.playtest({ mode: "auto", screenshots: true });
    }

    const previewEvery = manifest.previewEveryPhases ?? 1;
    let preview: string | undefined;
    if ((phase.screenshot ?? true) && (index + 1) % previewEvery === 0) {
      preview = (await runtime.screenshot({ type: "jpeg" })).path;
    }

    const consoleReport = await runtime.getConsole();
    await runtime.logProcedure({
      phase: phase.name,
      promptSummary: phase.prompt,
      creditDelta: delta?.burned,
      creditsAfter: (promptResult.creditsAfter as { remaining?: number } | undefined)?.remaining,
      consoleStatus: `${consoleReport.errorCount} errors, ${consoleReport.warningCount} warnings`,
      recordingFile: runtime.recorder.status().outputPattern,
      notes: preview ? `preview: ${preview}` : undefined,
    });

    phaseResults.push({
      name: phase.name,
      promptResult,
      playtestResult,
      preview,
      console: consoleReport,
    });
  }

  let recordingFiles: string[] | undefined;
  if (manifest.record !== false) {
    recordingFiles = (await runtime.recorder.stop()).files;
  }

  const endCredits = (await runtime.getCredits()) as { credits?: { remaining?: number } };
  if (startRemaining !== undefined && endCredits.credits?.remaining !== undefined) {
    burned = Math.max(burned, startRemaining - endCredits.credits.remaining);
  }

  await runtime.logProcedure({
    phase: "pipeline-complete",
    creditDelta: burned,
    creditsAfter: endCredits.credits?.remaining,
    recordingFile: recordingFiles?.[0],
    notes: `Finished ${manifest.name}`,
  });

  return {
    name: manifest.name,
    phases: phaseResults,
    creditsBurned: burned,
    recordingFiles,
    procedureLog: manifest.procedureLog ?? runtime.config.procedureLogPath,
  };
}

export function defaultPreviewPath(stateDir: string, phase: string): string {
  return join(stateDir, `preview-${phase}.jpg`);
}
