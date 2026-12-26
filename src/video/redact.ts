import { readFile } from "node:fs/promises";
import { SparkError } from "../errors.js";
import { runFfmpeg } from "./ffmpeg.js";

export interface RedactBox {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

export interface SpeedRampSegment {
  startSec: number;
  endSec: number;
  speed: number;
}

export interface RedactManifest {
  input: string;
  output: string;
  boxes?: RedactBox[];
  speedRamps?: SpeedRampSegment[];
}

export async function loadRedactManifest(path: string): Promise<RedactManifest> {
  const raw = JSON.parse(await readFile(path, "utf8")) as RedactManifest;
  if (!raw.input || !raw.output) {
    throw new SparkError("INVALID_REDACT_MANIFEST", "Redact manifest requires input and output paths.");
  }
  return raw;
}

export function buildRedactFilter(manifest: RedactManifest): string {
  const filters: string[] = [];
  for (const box of manifest.boxes ?? []) {
    filters.push(
      `delogo=x=${Math.round(box.x)}:y=${Math.round(box.y)}:w=${Math.round(box.width)}:h=${Math.round(box.height)}:show=0`,
    );
  }
  if (filters.length === 0) {
    filters.push("null");
  }
  return filters.join(",");
}

export async function redactRecording(manifest: RedactManifest): Promise<{ output: string; filter: string }> {
  const filter = buildRedactFilter(manifest);
  const args = ["-y", "-i", manifest.input, "-vf", filter, "-c:a", "copy", manifest.output];
  const result = await runFfmpeg(args, 10 * 60_000);
  if (result.code !== 0) {
    throw new SparkError("REDACT_FAILED", "ffmpeg redact failed", { stderr: result.stderr.slice(-2000) });
  }
  return { output: manifest.output, filter };
}

export async function blurScreenshotRegions(
  inputPng: Buffer,
  boxes: RedactBox[],
  outputPath: string,
): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  const tmpIn = `${outputPath}.src.png`;
  await writeFile(tmpIn, inputPng);
  const filter =
    boxes.length === 0
      ? "null"
      : boxes
          .map(
            (box) =>
              `delogo=x=${Math.round(box.x)}:y=${Math.round(box.y)}:w=${Math.round(box.width)}:h=${Math.round(box.height)}`,
          )
          .join(",");
  const result = await runFfmpeg(["-y", "-i", tmpIn, "-vf", filter, outputPath]);
  if (result.code !== 0) {
    throw new SparkError("SCREENSHOT_REDACT_FAILED", "Failed to redact screenshot", {
      stderr: result.stderr.slice(-2000),
    });
  }
}
