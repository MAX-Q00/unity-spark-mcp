import { resolveAutoLaunch } from "./browser/launcher.js";
import { DEFAULT_CDP_ENDPOINT, DEFAULT_CREDIT_WARN_THRESHOLD, DEFAULT_MIN_FREE_BYTES } from "./version.js";
import { defaultProcedureLogPath, defaultRecordingDir, defaultStateDir } from "./util/paths.js";

export interface RuntimeConfig {
  cdpEndpoint: string;
  profileDir?: string;
  selectorsPath?: string;
  sparkUrl: string;
  stateDir: string;
  recordingDir: string;
  procedureLogPath: string;
  minFreeBytes: number;
  creditWarnThreshold: number;
  headless: boolean;
  /** Auto-launch a local Chrome/Edge/Chromium with remote debugging when the CDP endpoint is offline. */
  autoLaunch: boolean;
  /** Browser profile directory used by the auto-launcher. */
  browserProfileDir?: string;
}

export interface RuntimeConfigInput {
  cdpEndpoint?: string;
  profileDir?: string;
  selectorsPath?: string;
  sparkUrl?: string;
  stateDir?: string;
  recordingDir?: string;
  procedureLogPath?: string;
  minFreeBytes?: number;
  creditWarnThreshold?: number;
  headless?: boolean;
  autoLaunch?: boolean;
  browserProfileDir?: string;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadRuntimeConfig(input: RuntimeConfigInput = {}): RuntimeConfig {
  return {
    cdpEndpoint: input.cdpEndpoint ?? process.env.UNITY_SPARK_CDP ?? DEFAULT_CDP_ENDPOINT,
    profileDir: input.profileDir ?? process.env.UNITY_SPARK_PROFILE,
    selectorsPath: input.selectorsPath ?? process.env.UNITY_SPARK_SELECTORS_PATH,
    sparkUrl: input.sparkUrl ?? process.env.UNITY_SPARK_URL ?? "https://spark.unity.com",
    stateDir: input.stateDir ?? defaultStateDir(),
    recordingDir: input.recordingDir ?? defaultRecordingDir(),
    procedureLogPath: input.procedureLogPath ?? defaultProcedureLogPath(),
    minFreeBytes: input.minFreeBytes ?? parsePositiveInt(process.env.UNITY_SPARK_MIN_DISK_BYTES, DEFAULT_MIN_FREE_BYTES),
    creditWarnThreshold:
      input.creditWarnThreshold ??
      parsePositiveInt(process.env.UNITY_SPARK_CREDIT_WARN, DEFAULT_CREDIT_WARN_THRESHOLD),
    headless: input.headless ?? process.env.UNITY_SPARK_HEADLESS === "1",
    autoLaunch: resolveAutoLaunch(input.autoLaunch),
    browserProfileDir: input.browserProfileDir ?? process.env.UNITY_SPARK_BROWSER_PROFILE,
  };
}
