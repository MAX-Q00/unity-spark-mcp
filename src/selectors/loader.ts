import { readFile } from "node:fs/promises";
import defaultProfileJson from "./profiles/default.json" with { type: "json" };
import { SparkError } from "../errors.js";
import { selectorProfileSchema, type SelectorProfile, type SelectorTarget } from "./schema.js";

export function parseSelectorProfile(raw: unknown): SelectorProfile {
  const parsed = selectorProfileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SparkError("INVALID_SELECTORS", "Selector profile failed validation", {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function loadDefaultProfile(): SelectorProfile {
  return parseSelectorProfile(defaultProfileJson);
}

export function mergeProfiles(base: SelectorProfile, override: SelectorProfile): SelectorProfile {
  const targets: Record<string, SelectorTarget> = { ...base.targets };
  for (const [id, target] of Object.entries(override.targets)) {
    targets[id] = target;
  }
  return {
    ...base,
    ...override,
    id: override.id || base.id,
    targets,
  };
}

export async function loadSelectorProfile(overridePath?: string): Promise<SelectorProfile> {
  const base = loadDefaultProfile();
  const path = overridePath ?? process.env.UNITY_SPARK_SELECTORS_PATH;
  if (!path) {
    return base;
  }
  const raw = JSON.parse(await readFile(path, "utf8")) as unknown;
  return mergeProfiles(base, parseSelectorProfile(raw));
}
