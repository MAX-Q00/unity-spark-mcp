import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { SparkError } from "../errors.js";

export const pipelinePhaseSchema = z.object({
  name: z.string().min(1),
  prompt: z.string().min(1),
  autoApprove: z.boolean().optional(),
  waitForCompletion: z.boolean().optional(),
  timeoutSec: z.number().positive().optional(),
  playtest: z.boolean().optional(),
  screenshot: z.boolean().optional(),
});

export const pipelineManifestSchema = z.object({
  name: z.string().min(1),
  brief: z.string().optional(),
  projectName: z.string().optional(),
  assetsDir: z.string().optional(),
  assets: z.array(z.string()).optional(),
  creditBudget: z.number().nonnegative().optional(),
  creditWarnThreshold: z.number().nonnegative().optional(),
  record: z.boolean().optional(),
  recordingDir: z.string().optional(),
  procedureLog: z.string().optional(),
  previewEveryPhases: z.number().int().positive().optional(),
  phases: z.array(pipelinePhaseSchema).min(1),
});

export type PipelinePhase = z.infer<typeof pipelinePhaseSchema>;
export type PipelineManifest = z.infer<typeof pipelineManifestSchema>;

export function parseManifest(raw: unknown): PipelineManifest {
  const parsed = pipelineManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SparkError("INVALID_MANIFEST", "Pipeline manifest failed validation", {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export async function loadManifest(path: string): Promise<PipelineManifest> {
  const text = await readFile(path, "utf8");
  const ext = extname(path).toLowerCase();
  const raw = ext === ".yaml" || ext === ".yml" ? parseYaml(text) : JSON.parse(text);
  return parseManifest(raw);
}
