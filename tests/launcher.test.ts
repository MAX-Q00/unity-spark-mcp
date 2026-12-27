import { describe, expect, it } from "vitest";
import {
  buildLaunchArgs,
  detectBrowsers,
  parseCdpEndpoint,
  resolveAutoLaunch,
} from "../src/browser/launcher.js";
import { loadRuntimeConfig } from "../src/config.js";

describe("browser auto-launcher", () => {
  it("detects Chrome before Edge on Windows", () => {
    const env = {
      PROGRAMFILES: "C:\\Program Files",
      "PROGRAMFILES(X86)": "C:\\Program Files (x86)",
      LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
    };
    const present = new Set([
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ]);
    const found = detectBrowsers({ platform: "win32", env, exists: (path) => present.has(path) });
    expect(found.map((item) => item.kind)).toEqual(["chrome", "edge"]);
  });

  it("falls back to Edge on Windows when Chrome is missing", () => {
    const env = { PROGRAMFILES: "C:\\Program Files" };
    const found = detectBrowsers({
      platform: "win32",
      env,
      exists: (path) => path.endsWith("msedge.exe"),
    });
    expect(found[0]?.kind).toBe("edge");
  });

  it("detects macOS app bundles and Linux PATH binaries", () => {
    const mac = detectBrowsers({
      platform: "darwin",
      env: { HOME: "/Users/me" },
      exists: (path) => path === "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    });
    expect(mac).toEqual([{ kind: "edge", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" }]);

    const linux = detectBrowsers({
      platform: "linux",
      env: { PATH: "/usr/bin:/snap/bin" },
      exists: (path) => path === "/usr/bin/chromium",
    });
    expect(linux[0]).toEqual({ kind: "chromium", path: "/usr/bin/chromium" });
  });

  it("honors UNITY_SPARK_BROWSER_PATH first", () => {
    const found = detectBrowsers({
      platform: "linux",
      env: { PATH: "/usr/bin", UNITY_SPARK_BROWSER_PATH: "/opt/custom/chrome" },
      exists: (path) => path === "/opt/custom/chrome" || path === "/usr/bin/google-chrome",
    });
    expect(found[0]?.path).toBe("/opt/custom/chrome");
  });

  it("builds remote-debugging launch args with a persistent profile", () => {
    const args = buildLaunchArgs({ port: 9333, profileDir: "/home/me/.unity-spark-mcp/browser-profile", url: "https://spark.unity.com" });
    expect(args).toContain("--remote-debugging-port=9333");
    expect(args).toContain("--user-data-dir=/home/me/.unity-spark-mcp/browser-profile");
    expect(args[args.length - 1]).toBe("https://spark.unity.com");
  });

  it("parses CDP endpoints and detects local hosts", () => {
    expect(parseCdpEndpoint("http://127.0.0.1:9222")).toMatchObject({ port: 9222, local: true });
    expect(parseCdpEndpoint("http://localhost:9333")).toMatchObject({ port: 9333, local: true });
    expect(parseCdpEndpoint("http://10.0.0.5:9222").local).toBe(false);
  });

  it("auto-launch defaults on and is disabled by flag or env", () => {
    expect(resolveAutoLaunch(undefined, {})).toBe(true);
    expect(resolveAutoLaunch(false, {})).toBe(false);
    expect(resolveAutoLaunch(undefined, { UNITY_SPARK_NO_AUTO_LAUNCH: "1" })).toBe(false);
    expect(loadRuntimeConfig({}).autoLaunch).toBe(true);
    expect(loadRuntimeConfig({ autoLaunch: false }).autoLaunch).toBe(false);
  });
});
