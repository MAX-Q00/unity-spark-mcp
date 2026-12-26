import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { nowIso } from "../util/sleep.js";

export interface ProcedureEntry {
  phase: string;
  promptSummary?: string;
  creditDelta?: number;
  creditsAfter?: number;
  consoleStatus?: string;
  recordingFile?: string;
  notes?: string;
  timestamp?: string;
}

export class ProcedureLogger {
  constructor(private readonly filePath: string) {}

  get path(): string {
    return this.filePath;
  }

  async ensure(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      await readFile(this.filePath, "utf8");
    } catch {
      const header = [
        "# Unity Spark procedure log",
        "",
        "Timestamped build transcript for QuSpace Studios LLC devlogs and narration.",
        "",
      ].join("\n");
      await writeFile(this.filePath, header, "utf8");
    }
  }

  async append(entry: ProcedureEntry): Promise<ProcedureEntry> {
    await this.ensure();
    const timestamp = entry.timestamp ?? nowIso();
    const lines = [
      `## ${timestamp}`,
      "",
      `- phase: ${entry.phase}`,
    ];
    if (entry.promptSummary) {
      lines.push(`- prompt: ${truncate(entry.promptSummary, 280)}`);
    }
    if (entry.creditDelta !== undefined) {
      lines.push(`- credit delta: ${entry.creditDelta}`);
    }
    if (entry.creditsAfter !== undefined) {
      lines.push(`- credits after: ${entry.creditsAfter}`);
    }
    if (entry.consoleStatus) {
      lines.push(`- console: ${entry.consoleStatus}`);
    }
    if (entry.recordingFile) {
      lines.push(`- recording: ${entry.recordingFile}`);
    }
    if (entry.notes) {
      lines.push(`- notes: ${entry.notes}`);
    }
    lines.push("");
    const previous = await readFile(this.filePath, "utf8");
    await writeFile(this.filePath, `${previous}${lines.join("\n")}`, "utf8");
    return { ...entry, timestamp };
  }
}

function truncate(value: string, max: number): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= max) {
    return compact;
  }
  return `${compact.slice(0, max - 1)}…`;
}
