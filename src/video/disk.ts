import { statfs } from "node:fs/promises";
import { DiskSpaceError } from "../errors.js";

export interface DiskSpaceReport {
  path: string;
  freeBytes: number;
  totalBytes: number;
  minFreeBytes: number;
  ok: boolean;
}

export async function inspectDiskSpace(path: string, minFreeBytes: number): Promise<DiskSpaceReport> {
  const stats = await statfs(path);
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  const totalBytes = Number(stats.blocks) * Number(stats.bsize);
  return {
    path,
    freeBytes,
    totalBytes,
    minFreeBytes,
    ok: freeBytes >= minFreeBytes,
  };
}

export async function assertDiskSpace(path: string, minFreeBytes: number): Promise<DiskSpaceReport> {
  const report = await inspectDiskSpace(path, minFreeBytes);
  if (!report.ok) {
    throw new DiskSpaceError(
      `Refusing to record: ${formatBytes(report.freeBytes)} free on ${path}, need at least ${formatBytes(minFreeBytes)}.`,
      { ...report },
    );
  }
  return report;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0] ?? "KB";
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i] ?? unit;
  }
  return `${value.toFixed(1)} ${unit}`;
}
