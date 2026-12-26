import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProcedureLogger } from "../src/procedure/logger.js";

describe("procedure logger", () => {
  it("creates a markdown transcript and appends timestamped entries", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spark-proc-"));
    const path = join(dir, "procedure_log.md");
    const logger = new ProcedureLogger(path);
    await logger.append({
      phase: "blockout",
      promptSummary: "Add floating platforms",
      creditDelta: 42,
      consoleStatus: "0 errors",
      recordingFile: "spark-001.mkv",
    });
    const text = await readFile(path, "utf8");
    expect(text).toContain("# Unity Spark procedure log");
    expect(text).toContain("- phase: blockout");
    expect(text).toContain("- credit delta: 42");
    expect(text).toContain("spark-001.mkv");
  });
});
