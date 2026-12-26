import { describe, expect, it } from "vitest";
import { buildRecorderArgs } from "../src/video/recorder.js";
import { buildRedactFilter } from "../src/video/redact.js";

describe("recorder and redact helpers", () => {
  it("builds platform ffmpeg args with MKV segmenting", () => {
    const args = buildRecorderArgs({
      outputDir: "/tmp",
      stateDir: "/tmp",
      minFreeBytes: 1,
      outputPattern: "/tmp/spark-%03d.mkv",
      width: 1280,
      height: 720,
    });
    expect(args).toContain("-f");
    expect(args).toContain("segment");
    expect(args.at(-1)).toBe("/tmp/spark-%03d.mkv");
    if (process.platform === "linux") {
      expect(args).toContain("x11grab");
    }
  });

  it("builds delogo filters for privacy boxes", () => {
    const filter = buildRedactFilter({
      input: "in.mkv",
      output: "out.mkv",
      boxes: [{ x: 10, y: 20, width: 100, height: 30 }],
    });
    expect(filter).toContain("delogo=x=10:y=20:w=100:h=30");
  });
});
