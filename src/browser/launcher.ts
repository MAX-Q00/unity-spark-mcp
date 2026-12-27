import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, posix, win32 } from "node:path";
import { BrowserConnectionError } from "../errors.js";
import { log } from "../logger.js";
import { sleep } from "../util/sleep.js";
import { SPARK_HOME_URL } from "../version.js";

export type BrowserKind = "chrome" | "edge" | "chromium";

export interface BrowserCandidate {
  kind: BrowserKind;
  path: string;
}

export interface DetectOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  /** Restrict detection to one browser family. */
  prefer?: BrowserKind;
}

export const DEFAULT_BROWSER_PROFILE_DIRNAME = "browser-profile";

export function defaultBrowserProfileDir(): string {
  return process.env.UNITY_SPARK_BROWSER_PROFILE ?? join(homedir(), ".unity-spark-mcp", DEFAULT_BROWSER_PROFILE_DIRNAME);
}

function windowsCandidates(env: NodeJS.ProcessEnv): BrowserCandidate[] {
  const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(
    (value): value is string => Boolean(value),
  );
  const out: BrowserCandidate[] = [];
  for (const root of roots) {
    out.push({ kind: "chrome", path: win32.join(root, "Google", "Chrome", "Application", "chrome.exe") });
  }
  for (const root of roots) {
    out.push({ kind: "edge", path: win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe") });
  }
  for (const root of roots) {
    out.push({ kind: "chromium", path: win32.join(root, "Chromium", "Application", "chrome.exe") });
  }
  return out;
}

function macCandidates(env: NodeJS.ProcessEnv): BrowserCandidate[] {
  const home = env.HOME ?? homedir();
  const bases = ["/Applications", posix.join(home, "Applications")];
  const out: BrowserCandidate[] = [];
  for (const base of bases) {
    out.push({ kind: "chrome", path: posix.join(base, "Google Chrome.app", "Contents", "MacOS", "Google Chrome") });
  }
  for (const base of bases) {
    out.push({ kind: "edge", path: posix.join(base, "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge") });
  }
  for (const base of bases) {
    out.push({ kind: "chromium", path: posix.join(base, "Chromium.app", "Contents", "MacOS", "Chromium") });
  }
  return out;
}

const LINUX_BINARIES: Array<{ kind: BrowserKind; names: string[] }> = [
  { kind: "chrome", names: ["google-chrome", "google-chrome-stable", "google-chrome-beta"] },
  { kind: "edge", names: ["microsoft-edge", "microsoft-edge-stable", "microsoft-edge-beta"] },
  { kind: "chromium", names: ["chromium", "chromium-browser"] },
];

function linuxCandidates(env: NodeJS.ProcessEnv): BrowserCandidate[] {
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const extra = ["/usr/bin", "/usr/local/bin", "/snap/bin", "/opt/google/chrome", "/opt/microsoft/msedge"];
  const search = [...new Set([...dirs, ...extra])];
  const out: BrowserCandidate[] = [];
  for (const group of LINUX_BINARIES) {
    for (const name of group.names) {
      for (const dir of search) {
        out.push({ kind: group.kind, path: join(dir, name) });
      }
    }
  }
  return out;
}

/** Ordered list of Chromium-family browsers installed on this machine (Chrome, then Edge, then Chromium). */
export function detectBrowsers(options: DetectOptions = {}): BrowserCandidate[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  let candidates: BrowserCandidate[];
  if (platform === "win32") {
    candidates = windowsCandidates(env);
  } else if (platform === "darwin") {
    candidates = macCandidates(env);
  } else {
    candidates = linuxCandidates(env);
  }
  if (env.UNITY_SPARK_BROWSER_PATH) {
    candidates = [{ kind: options.prefer ?? "chrome", path: env.UNITY_SPARK_BROWSER_PATH }, ...candidates];
  }
  if (options.prefer) {
    candidates = candidates.filter((candidate) => candidate.kind === options.prefer);
  }
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.path) || !exists(candidate.path)) {
      return false;
    }
    seen.add(candidate.path);
    return true;
  });
}

export function parseCdpEndpoint(endpoint: string): { host: string; port: number; local: boolean; versionUrl: string } {
  let url: URL;
  try {
    url = new URL(endpoint.includes("://") ? endpoint : `http://${endpoint}`);
  } catch {
    url = new URL("http://127.0.0.1:9222");
  }
  const port = url.port ? Number.parseInt(url.port, 10) : url.protocol === "https:" || url.protocol === "wss:" ? 443 : 80;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const local = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "0.0.0.0";
  const scheme = url.protocol === "wss:" ? "https:" : url.protocol === "ws:" ? "http:" : url.protocol;
  return { host, port, local, versionUrl: `${scheme}//${url.host}/json/version` };
}

export async function isCdpOnline(endpoint: string, timeoutMs = 1500): Promise<boolean> {
  const { versionUrl } = parseCdpEndpoint(endpoint);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(versionUrl, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function waitForCdp(endpoint: string, timeoutMs = 30_000, intervalMs = 400): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isCdpOnline(endpoint)) {
      return true;
    }
    await sleep(intervalMs);
  }
  return isCdpOnline(endpoint);
}

export interface LaunchBrowserOptions {
  port?: number;
  profileDir?: string;
  url?: string;
  browserPath?: string;
  prefer?: BrowserKind;
  headless?: boolean;
  waitTimeoutMs?: number;
  spawnFn?: typeof spawn;
  detect?: DetectOptions;
}

export interface LaunchBrowserResult {
  launched: boolean;
  alreadyRunning: boolean;
  cdpEndpoint: string;
  browser?: BrowserCandidate;
  profileDir: string;
  pid?: number;
  args: string[];
}

export function buildLaunchArgs(options: { port: number; profileDir: string; url: string; headless?: boolean }): string[] {
  const args = [
    `--remote-debugging-port=${options.port}`,
    `--user-data-dir=${options.profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];
  if (options.headless) {
    args.push("--headless=new");
  }
  args.push(options.url);
  return args;
}

/** Launch Chrome / Edge / Chromium with remote debugging and a persistent unity-spark-mcp profile. */
export async function launchBrowser(options: LaunchBrowserOptions = {}): Promise<LaunchBrowserResult> {
  const port = options.port ?? 9222;
  const cdpEndpoint = `http://127.0.0.1:${port}`;
  const profileDir = options.profileDir ?? defaultBrowserProfileDir();
  const url = options.url ?? SPARK_HOME_URL;
  if (await isCdpOnline(cdpEndpoint)) {
    return { launched: false, alreadyRunning: true, cdpEndpoint, profileDir, args: [] };
  }
  const detected = options.browserPath
    ? [{ kind: options.prefer ?? ("chrome" as BrowserKind), path: options.browserPath }]
    : detectBrowsers({ ...(options.detect ?? {}), prefer: options.prefer });
  const browser = detected[0];
  if (!browser) {
    throw new BrowserConnectionError(
      "No Chrome, Edge, or Chromium install was found. Install one, or set UNITY_SPARK_BROWSER_PATH to the browser executable.",
      { platform: options.detect?.platform ?? process.platform },
    );
  }
  const args = buildLaunchArgs({ port, profileDir, url, headless: options.headless });
  const spawnFn = options.spawnFn ?? spawn;
  const child = spawnFn(browser.path, args, { detached: true, stdio: "ignore" });
  child.unref?.();
  log.info("Launched browser with remote debugging", { browser: browser.path, port, profileDir });
  const online = await waitForCdp(cdpEndpoint, options.waitTimeoutMs ?? 30_000);
  if (!online) {
    throw new BrowserConnectionError(
      `Launched ${browser.path} but CDP at ${cdpEndpoint} did not come online. If that browser was already open without remote debugging, close it and retry.`,
      { browser: browser.path, port },
    );
  }
  return { launched: true, alreadyRunning: false, cdpEndpoint, browser, profileDir, pid: child.pid, args };
}

export interface EnsureCdpOptions {
  autoLaunch: boolean;
  profileDir?: string;
  sparkUrl?: string;
  headless?: boolean;
  prefer?: BrowserKind;
}

/**
 * If the CDP endpoint is offline and auto-launch is enabled, start a local Chromium-family
 * browser with remote debugging and wait for CDP. Returns true when a browser was launched.
 */
export async function ensureCdpAvailable(endpoint: string, options: EnsureCdpOptions): Promise<boolean> {
  if (!options.autoLaunch) {
    return false;
  }
  const parsed = parseCdpEndpoint(endpoint);
  if (!parsed.local) {
    return false;
  }
  if (await isCdpOnline(endpoint)) {
    return false;
  }
  log.warn(`CDP endpoint ${endpoint} is offline; auto-launching a browser (disable with --no-auto-launch)`);
  await launchBrowser({
    port: parsed.port,
    profileDir: options.profileDir,
    url: options.sparkUrl,
    headless: options.headless,
    prefer: options.prefer,
  });
  return true;
}

export function resolveAutoLaunch(flag: boolean | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (flag === false) {
    return false;
  }
  const raw = (env.UNITY_SPARK_NO_AUTO_LAUNCH ?? "").trim().toLowerCase();
  if (raw === "1" || raw === "true" || raw === "yes") {
    return false;
  }
  return true;
}
