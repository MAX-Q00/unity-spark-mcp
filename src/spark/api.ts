import type { DomDriver } from "../dom/types.js";
import { SparkError } from "../errors.js";

/**
 * Read-only bridge to Unity Spark's in-page `window.spark` API.
 *
 * Every namespace/method pair below was verified live on spark.unity.com/editor
 * (live editor draft, 2026-12-28) by read-only CDP Runtime.evaluate. Only getters
 * are allowlisted; mutating methods (restore, delete, publish, input, play mode
 * toggles, script writes) are deliberately absent so no caller can reach them
 * through this bridge.
 */
export const SPARK_API_READ_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  app: ["getAppState"],
  build: ["info"],
  time: ["getTimeScale", "getGameTime", "getFrameCount"],
  script: ["list", "get", "outline", "search", "info", "warnings", "check"],
  savedCheck: ["getAll"],
  saveData: ["getSaveDataEntries"],
  observe: ["console", "errors", "logs"],
  gameObject: ["getSceneObjectsSummary", "getHierarchyChildren", "searchHierarchy", "get"],
  component: ["list", "get"],
  asset: ["children", "searchLibrary", "path"],
  changeHistory: ["list", "listMarkers"],
  draft: ["publishState", "publishActiveJobs", "getName"],
  gameplay: ["validateDraft"],
  selection: ["getSelection"],
  workspace: ["listLayouts"],
  project: ["getSelectedProject"],
  stats: ["getPerformanceStats", "getDocumentStats"],
  uiExtension: ["getUiExtensions"],
  gameBrief: ["get"],
};

export function isSparkApiReadAllowed(namespace: string, method: string): boolean {
  return (SPARK_API_READ_ALLOWLIST[namespace] ?? []).includes(method);
}

interface BridgeEnvelope {
  ok: boolean;
  code?: string;
  message?: string;
  value?: unknown;
}

/**
 * Build the in-page expression. Arguments are JSON-encoded into the expression,
 * and the namespace/method are checked against the allowlist both here and in the page.
 */
export function buildSparkApiExpression(namespace: string, method: string, args: unknown[] = []): string {
  if (!/^[A-Za-z_$][\w$]*$/.test(namespace) || !/^[A-Za-z_$][\w$]*$/.test(method)) {
    throw new SparkError("INVALID_ARGUMENT", `Invalid Spark API path ${namespace}.${method}`);
  }
  const payload = JSON.stringify({ namespace, method, args, allow: SPARK_API_READ_ALLOWLIST });
  return `(async () => {
    const req = ${payload};
    const spark = window.spark;
    if (!spark) return { ok: false, code: "SPARK_API_UNAVAILABLE", message: "window.spark is not present on this page." };
    const allowed = req.allow[req.namespace] || [];
    if (!allowed.includes(req.method)) return { ok: false, code: "SPARK_API_BLOCKED", message: "spark." + req.namespace + "." + req.method + " is not an allowlisted read-only call." };
    const ns = spark[req.namespace];
    if (!ns || typeof ns[req.method] !== "function") return { ok: false, code: "SPARK_API_UNAVAILABLE", message: "spark." + req.namespace + "." + req.method + " is not available in this Spark build." };
    try {
      const value = await ns[req.method](...req.args);
      return { ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) };
    } catch (e) {
      return { ok: false, code: "SPARK_API_ERROR", message: String(e && e.message ? e.message : e) };
    }
  })()`;
}

export async function callSparkApi<T = unknown>(
  driver: DomDriver,
  namespace: string,
  method: string,
  args: unknown[] = [],
): Promise<T> {
  if (!isSparkApiReadAllowed(namespace, method)) {
    throw new SparkError(
      "SPARK_API_BLOCKED",
      `spark.${namespace}.${method} is not an allowlisted read-only call.`,
    );
  }
  const expression = buildSparkApiExpression(namespace, method, args);
  let result: BridgeEnvelope | undefined;
  try {
    result = await driver.evaluate<BridgeEnvelope | undefined>(expression);
  } catch (error) {
    throw new SparkError("SPARK_API_ERROR", `Evaluating spark.${namespace}.${method} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!result || typeof result !== "object" || typeof result.ok !== "boolean") {
    throw new SparkError(
      "SPARK_API_UNAVAILABLE",
      `window.spark did not answer spark.${namespace}.${method}. Open a Unity Spark editor tab (spark.unity.com/editor) in the attached browser.`,
      { namespace, method },
    );
  }
  if (!result.ok) {
    throw new SparkError(result.code ?? "SPARK_API_ERROR", result.message ?? `spark.${namespace}.${method} failed.`, {
      namespace,
      method,
    });
  }
  return result.value as T;
}

export function parseMaybeJson<T>(value: unknown): T {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return value as unknown as T;
    }
  }
  return value as T;
}
