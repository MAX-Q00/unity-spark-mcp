import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { SparkError } from "../errors.js";
import { log } from "../logger.js";
import { nowIso } from "../util/sleep.js";
import { assertDiskSpace } from "./disk.js";
import { spawnFfmpeg } from "./ffmpeg.js";

export interface RecorderOptions {
  outputDir: string;
  stateDir: string;
  minFreeBytes: number;
  width?: number;
  height?: number;
  offsetX?: number;
  offsetY?: number;
  framerate?: number;
  segmentSeconds?: number;
  encoder?: "auto" | "libx264" | "h264_nvenc";
  display?: string;
}

export interface RecorderState {
  running: boolean;
  pid?: number;
  startedAt?: string;
  outputPattern?: string;
  outputDir?: string;
  platform: NodeJS.Platform;
}

export class ScreenRecorder {
  private child?: ChildProcess;
  private state: RecorderState = { running: false, platform: process.platform };

  constructor(private readonly options: RecorderOptions) {}

  status(): RecorderState {
    return { ...this.state, running: Boolean(this.child && !this.child.killed) || this.state.running };
  }

  async start(): Promise<RecorderState> {
    if (this.child && !this.child.killed) {
      return this.status();
    }
    await mkdir(this.options.outputDir, { recursive: true });
    await mkdir(this.options.stateDir, { recursive: true });
    await assertDiskSpace(this.options.outputDir, this.options.minFreeBytes);

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const pattern = join(this.options.outputDir, `spark-${stamp}-%03d.mkv`);
    const args = buildRecorderArgs({
      ...this.options,
      outputPattern: pattern,
    });
    log.info("Starting ffmpeg recorder", { args });
    const child = spawnFfmpeg(args);
    this.child = child;
    this.state = {
      running: true,
      pid: child.pid,
      startedAt: nowIso(),
      outputPattern: pattern,
      outputDir: this.options.outputDir,
      platform: process.platform,
    };
    await this.persist();

    child.stderr?.on("data", (chunk: Buffer) => {
      log.debug("ffmpeg", chunk.toString("utf8").trim());
    });
    child.on("exit", (code) => {
      log.info("ffmpeg recorder exited", { code });
      this.state.running = false;
      this.child = undefined;
      void this.persist();
    });
    child.on("error", (error) => {
      log.error("ffmpeg recorder failed", { message: error.message });
      this.state.running = false;
    });
    return this.status();
  }

  async stop(): Promise<RecorderState & { files: string[] }> {
    const child = this.child;
    if (child && !child.killed) {
      await gracefulStop(child);
    }
    this.child = undefined;
    this.state.running = false;
    await this.persist();
    const files = await listRecordings(this.options.outputDir);
    return { ...this.status(), files };
  }

  async recover(): Promise<RecorderState> {
    try {
      const raw = JSON.parse(await readFile(this.statePath(), "utf8")) as RecorderState;
      this.state = raw;
      if (raw.pid && isPidAlive(raw.pid)) {
        this.state.running = true;
      } else {
        this.state.running = false;
      }
    } catch {
      this.state = { running: false, platform: process.platform };
    }
    return this.status();
  }

  private statePath(): string {
    return join(this.options.stateDir, "recorder.json");
  }

  private async persist(): Promise<void> {
    await mkdir(this.options.stateDir, { recursive: true });
    await writeFile(this.statePath(), JSON.stringify(this.state, null, 2), "utf8");
  }
}

export function buildRecorderArgs(options: RecorderOptions & { outputPattern: string }): string[] {
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const framerate = options.framerate ?? 30;
  const segmentSeconds = options.segmentSeconds ?? 60;
  const encoder = resolveEncoder(options.encoder);
  const input = platformInput({
    width,
    height,
    offsetX,
    offsetY,
    framerate,
    display: options.display,
  });
  return [
    "-y",
    ...input,
    "-c:v",
    encoder,
    "-preset",
    encoder === "h264_nvenc" ? "p4" : "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-f",
    "segment",
    "-segment_time",
    String(segmentSeconds),
    "-reset_timestamps",
    "1",
    options.outputPattern,
  ];
}

function resolveEncoder(encoder: RecorderOptions["encoder"]): string {
  if (encoder && encoder !== "auto") {
    return encoder;
  }
  if (process.platform === "win32") {
    return "h264_nvenc";
  }
  return "libx264";
}

function platformInput(options: {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  framerate: number;
  display?: string;
}): string[] {
  switch (process.platform) {
    case "win32":
      return [
        "-f",
        "gdigrab",
        "-framerate",
        String(options.framerate),
        "-offset_x",
        String(options.offsetX),
        "-offset_y",
        String(options.offsetY),
        "-video_size",
        `${options.width}x${options.height}`,
        "-i",
        "desktop",
      ];
    case "darwin":
      return [
        "-f",
        "avfoundation",
        "-framerate",
        String(options.framerate),
        "-i",
        options.display ?? "1:none",
      ];
    case "linux":
      return [
        "-f",
        "x11grab",
        "-framerate",
        String(options.framerate),
        "-video_size",
        `${options.width}x${options.height}`,
        "-i",
        `${options.display ?? process.env.DISPLAY ?? ":0.0"}+${options.offsetX},${options.offsetY}`,
      ];
    default:
      throw new SparkError("UNSUPPORTED_PLATFORM", `Screen recording is not supported on ${process.platform}`);
  }
}

async function gracefulStop(child: ChildProcess): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 8_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    if (process.platform === "win32") {
      child.kill("SIGINT");
    } else {
      child.kill("SIGINT");
    }
  });
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function listRecordings(dir: string): Promise<string[]> {
  try {
    const names = await readdir(dir);
    return names.filter((name) => name.endsWith(".mkv") || name.endsWith(".mp4")).map((name) => join(dir, name));
  } catch {
    return [];
  }
}
