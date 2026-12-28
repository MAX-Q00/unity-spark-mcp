import type { DomDriver } from "../dom/types.js";
import { SparkError } from "../errors.js";

/**
 * Narrow write bridge to Unity Spark's in-page `window.spark` API.
 * Only the two approved mutating calls are reachable:
 *   changeHistory.restore(position)        -- signature verified read-only: function(position)
 *   saveData.deleteSaveDataEntry(kind,key) -- signature verified read-only: function(kind, key)
 * Callers must enforce confirm/allowlist guards before invoking this.
 */
export const SPARK_API_WRITE_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  changeHistory: ["restore"],
  saveData: ["deleteSaveDataEntry"],
};

interface BridgeEnvelope {
  ok: boolean;
  code?: string;
  message?: string;
  value?: unknown;
}

export function buildSparkApiWriteExpression(namespace: string, method: string, args: unknown[] = []): string {
  if (!(SPARK_API_WRITE_ALLOWLIST[namespace] ?? []).includes(method)) {
    throw new SparkError("SPARK_API_BLOCKED", `spark.${namespace}.${method} is not an allowlisted write call.`);
  }
  const payload = JSON.stringify({ namespace, method, args, allow: SPARK_API_WRITE_ALLOWLIST });
  return `(async () => {
    const req = ${payload};
    const spark = window.spark;
    if (!spark) return { ok: false, code: "SPARK_API_UNAVAILABLE", message: "window.spark is not present on this page." };
    const allowed = req.allow[req.namespace] || [];
    if (!allowed.includes(req.method)) return { ok: false, code: "SPARK_API_BLOCKED", message: "not allowlisted" };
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

export async function callSparkApiWrite<T = unknown>(
  driver: DomDriver,
  namespace: string,
  method: string,
  args: unknown[] = [],
): Promise<T> {
  const expression = buildSparkApiWriteExpression(namespace, method, args);
  let result: BridgeEnvelope | undefined;
  try {
    result = await driver.evaluate<BridgeEnvelope | undefined>(expression);
  } catch (error) {
    throw new SparkError("SPARK_API_ERROR", `Calling spark.${namespace}.${method} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!result || typeof result !== "object" || typeof result.ok !== "boolean") {
    throw new SparkError("SPARK_API_UNAVAILABLE", `window.spark did not answer spark.${namespace}.${method}.`, { namespace, method });
  }
  if (!result.ok) {
    throw new SparkError(result.code ?? "SPARK_API_ERROR", result.message ?? `spark.${namespace}.${method} failed.`, { namespace, method });
  }
  return result.value as T;
}

/**
 * Read pending approval cards from the DOM, plus functionId/args from the React
 * fiber when reachable. Read-only: tags nothing that changes app state beyond a
 * data attribute used to target the click.
 */
export const APPROVAL_SCAN_SCRIPT = `(() => {
  const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
  const buttons = Array.from(document.querySelectorAll("button,[role=button]")).filter((b) => visible(b));
  const label = (b) => norm(b.getAttribute("aria-label") || b.innerText || b.textContent);
  const anchors = buttons.filter((b) => /^(Allow once|Approve)$/i.test(label(b)));
  const fiberOf = (el) => { const k = Object.keys(el).find((n) => n.startsWith("__reactFiber$") || n.startsWith("__reactInternalInstance$")); return k ? el[k] : null; };
  const cards = anchors.map((anchor, index) => {
    let card = anchor.parentElement;
    for (let i = 0; i < 8 && card; i++) {
      const labels = Array.from(card.querySelectorAll("button,[role=button]")).map(label);
      if (labels.some((l) => /^Deny$/i.test(l))) break;
      card = card.parentElement;
    }
    card = card || anchor.parentElement || anchor;
    const cardButtons = Array.from(card.querySelectorAll("button,[role=button]")).filter(visible);
    const ids = {};
    cardButtons.forEach((b, j) => { const id = "approval-" + index + "-" + j; b.setAttribute("data-unity-spark-mcp-approval", id); ids[label(b)] = id; });
    let pending;
    let f = fiberOf(anchor);
    for (let depth = 0; f && depth < 40 && !pending; depth++) {
      const p = f.memoizedProps;
      if (p && typeof p === "object") {
        if (p.pending && typeof p.pending === "object" && typeof p.pending.functionId === "string") pending = p.pending;
        else if (typeof p.functionId === "string") pending = p;
      }
      f = f.return;
    }
    let args;
    try { args = pending && pending.args !== undefined ? JSON.parse(JSON.stringify(pending.args)) : undefined; } catch (e) { args = undefined; }
    const text = norm(card.innerText || card.textContent).slice(0, 600);
    const titleMatch = text.match(/Allow ([^?]{1,120})\\?/);
    return {
      index,
      text,
      title: titleMatch ? titleMatch[1] : undefined,
      functionId: pending ? pending.functionId : undefined,
      args,
      buttons: cardButtons.map(label),
      buttonIds: ids,
    };
  });
  return cards;
})()`;
