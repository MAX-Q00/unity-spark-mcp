import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkError } from "../src/errors.js";
import { loadManifest, parseManifest } from "../src/pipeline/manifest.js";

describe("manifest validation", () => {
  it("accepts a complete JSON pipeline", () => {
    const manifest = parseManifest({
      name: "demo",
      phases: [{ name: "blockout", prompt: "Add platforms" }],
    });
    expect(manifest.phases).toHaveLength(1);
  });

  it("rejects a manifest with no phases", () => {
    expect(() => parseManifest({ name: "demo", phases: [] })).toThrow(SparkError);
  });

  it("loads YAML manifests from disk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spark-manifest-"));
    const path = join(dir, "pipeline.yaml");
    await writeFile(
      path,
      ["name: yaml-demo", "phases:", "  - name: polish", "    prompt: Add sunset lighting"].join("\n"),
      "utf8",
    );
    const manifest = await loadManifest(path);
    expect(manifest.name).toBe("yaml-demo");
    expect(manifest.phases[0]?.name).toBe("polish");
  });
});
