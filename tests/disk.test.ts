import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DiskSpaceError } from "../src/errors.js";
import { assertDiskSpace, inspectDiskSpace } from "../src/video/disk.js";

describe("disk-space guard", () => {
  it("reports free space for a real directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spark-disk-"));
    const report = await inspectDiskSpace(dir, 1);
    expect(report.ok).toBe(true);
    expect(report.freeBytes).toBeGreaterThan(0);
  });

  it("refuses to proceed when the minimum free space is impossibly high", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spark-disk-"));
    await expect(assertDiskSpace(dir, Number.MAX_SAFE_INTEGER)).rejects.toBeInstanceOf(DiskSpaceError);
  });
});
