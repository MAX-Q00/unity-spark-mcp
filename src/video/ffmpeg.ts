import { spawn, type ChildProcess } from "node:child_process";
import { SparkError } from "../errors.js";

export interface FfmpegRunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function ffmpegBinary(): string {
  return process.env.FFMPEG_PATH ?? "ffmpeg";
}

export async function runFfmpeg(args: string[], timeoutMs = 120_000): Promise<FfmpegRunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBinary(), args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new SparkError("FFMPEG_TIMEOUT", `ffmpeg timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new SparkError("FFMPEG_MISSING", `Unable to start ffmpeg: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

export function spawnFfmpeg(args: string[]): ChildProcess {
  return spawn(ffmpegBinary(), args, { stdio: ["ignore", "pipe", "pipe"] });
}
