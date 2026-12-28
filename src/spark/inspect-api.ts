import type { DomDriver, DomElementSnapshot, PageSnapshot } from "../dom/types.js";
import { SparkError } from "../errors.js";
import { callSparkApi, parseMaybeJson } from "./api.js";

type Obj = Record<string, unknown>;

function asArray(value: unknown): Obj[] {
  const parsed = parseMaybeJson<unknown>(value);
  if (Array.isArray(parsed)) {
    return parsed as Obj[];
  }
  if (parsed && typeof parsed === "object") {
    for (const key of ["items", "entries", "checks", "objects", "results", "children"]) {
      const inner = (parsed as Obj)[key];
      if (Array.isArray(inner)) {
        return inner as Obj[];
      }
    }
  }
  return [];
}

function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return fallback;
  }
  return Math.max(1, Math.min(max, Math.floor(limit)));
}

export async function getAppState(driver: DomDriver): Promise<Obj> {
  const [state, timeScale, build] = await Promise.all([
    callSparkApi<Obj>(driver, "app", "getAppState"),
    callSparkApi<number>(driver, "time", "getTimeScale").catch(() => undefined),
    callSparkApi<Obj>(driver, "build", "info").catch(() => undefined),
  ]);
  return {
    ...state,
    timeScale: timeScale ?? state?.timeScale,
    build: build ? { engine: build.engine, client: build.client, draftVersion: build.draftVersion } : undefined,
    url: driver.url(),
  };
}

export interface ScriptSummary {
  name: string;
  guid: string;
  isFolder: boolean;
  isFaulty?: boolean;
}

export async function listScripts(driver: DomDriver, options: { filter?: string } = {}): Promise<{ count: number; scripts: ScriptSummary[] }> {
  const list = asArray(await callSparkApi(driver, "script", "list"));
  const filter = options.filter?.toLowerCase();
  const scripts = list
    .map((item) => ({
      name: String(item.name ?? ""),
      guid: String(item.guid ?? ""),
      isFolder: Boolean(item.isFolder),
      isFaulty: Boolean(item.isFaulty),
    }))
    .filter((item) => !filter || item.name.toLowerCase().includes(filter));
  return { count: scripts.length, scripts };
}

async function resolveScript(driver: DomDriver, nameOrGuid: string): Promise<ScriptSummary> {
  const { scripts } = await listScripts(driver);
  const needle = nameOrGuid.trim().replace(/\.luau$/i, "").split(/[\\/]/).pop() ?? nameOrGuid;
  const hit =
    scripts.find((s) => s.guid === nameOrGuid) ??
    scripts.find((s) => s.name === needle) ??
    scripts.find((s) => s.name.toLowerCase() === needle.toLowerCase());
  if (!hit) {
    throw new SparkError("NOT_FOUND", `Script "${nameOrGuid}" was not found. Use spark_list_scripts to see script names.`, {
      available: scripts.slice(0, 100).map((s) => s.name),
    });
  }
  return hit;
}

export async function getScript(
  driver: DomDriver,
  options: { name: string; outline?: boolean; startLine?: number; endLine?: number },
): Promise<Obj> {
  const script = await resolveScript(driver, options.name);
  const source = String((await callSparkApi<unknown>(driver, "script", "get", [script.guid])) ?? "");
  const lines = source.split("\n");
  const start = options.startLine && options.startLine > 0 ? Math.floor(options.startLine) : 1;
  const end = options.endLine && options.endLine >= start ? Math.floor(options.endLine) : lines.length;
  const sliced = lines.slice(start - 1, end).join("\n");
  const result: Obj = {
    name: script.name,
    guid: script.guid,
    totalLines: lines.length,
    startLine: start,
    endLine: Math.min(end, lines.length),
    source: sliced,
  };
  if (options.outline) {
    result.outline = await callSparkApi(driver, "script", "outline", [script.guid]).catch((error: unknown) => ({
      unavailable: error instanceof Error ? error.message : String(error),
    }));
  }
  return result;
}

export async function searchScripts(
  driver: DomDriver,
  options: { query: string; limit?: number },
): Promise<Obj> {
  if (!options.query) {
    throw new SparkError("INVALID_ARGUMENT", "query is required");
  }
  const raw = await callSparkApi<unknown>(driver, "script", "search", [options.query]);
  const matches = asArray(raw);
  const limit = clampLimit(options.limit, 50, 500);
  const total =
    raw && typeof raw === "object" && typeof (raw as Obj).totalMatches === "number"
      ? ((raw as Obj).totalMatches as number)
      : matches.length;
  return {
    query: options.query,
    totalMatches: total,
    returned: Math.min(limit, matches.length),
    matches: matches.slice(0, limit).map((m) => ({
      script: m.script,
      guid: m.guid,
      line: m.line,
      text: typeof m.text === "string" ? m.text.slice(0, 300) : m.text,
      enclosing: m.enclosing && typeof m.enclosing === "object" ? (m.enclosing as Obj).name : undefined,
    })),
  };
}

export async function getHierarchy(
  driver: DomDriver,
  options: { parentId?: string; query?: string; mode?: "name" | "type"; limit?: number } = {},
): Promise<Obj> {
  const limit = clampLimit(options.limit, 200, 1000);
  if (options.query) {
    const rows = asArray(await callSparkApi(driver, "gameObject", "searchHierarchy", [options.query, options.mode ?? "name", 0, limit]));
    return { query: options.query, mode: options.mode ?? "name", count: rows.length, objects: rows.map(compactHierarchyRow) };
  }
  if (options.parentId) {
    const rows = asArray(await callSparkApi(driver, "gameObject", "getHierarchyChildren", [options.parentId, 0, limit]));
    return { parentId: options.parentId, count: rows.length, objects: rows.map(compactHierarchyRow) };
  }
  const summary = parseMaybeJson<Obj>(await callSparkApi(driver, "gameObject", "getSceneObjectsSummary"));
  const roots = asArray(summary);
  return {
    total: summary && typeof summary === "object" ? summary.total : roots.length,
    shown: summary && typeof summary === "object" ? summary.shown : roots.length,
    note: summary && typeof summary === "object" ? summary.note : undefined,
    roots: roots.map((o) => summarizeNode(o, 0)),
  };
}

function compactHierarchyRow(row: Obj): Obj {
  return {
    instanceId: row.instanceId,
    parentInstanceId: row.parentInstanceId,
    name: row.name,
    activeSelf: row.activeSelf,
    childCount: row.childCount,
    components: row.componentTypeNames,
    isPrefabInstance: row.isPrefabInstance,
  };
}

function summarizeNode(node: Obj, depth: number): Obj {
  const out: Obj = {
    instanceId: node.instanceId,
    name: node.name,
    components: node.types,
    childCount: node.childCount,
  };
  if (node.disabledComponents) {
    out.disabledComponents = true;
  }
  if (Array.isArray(node.children) && depth < 3) {
    out.children = (node.children as Obj[]).map((child) => summarizeNode(child, depth + 1));
  }
  return out;
}

export async function inspectObject(
  driver: DomDriver,
  options: { instanceId?: string; name?: string; component?: string },
): Promise<Obj> {
  let instanceId = options.instanceId;
  if (!instanceId && options.name) {
    const rows = asArray(await callSparkApi(driver, "gameObject", "searchHierarchy", [options.name, "name", 0, 20]));
    const exact = rows.find((r) => String(r.name).toLowerCase() === options.name!.toLowerCase()) ?? rows[0];
    if (!exact) {
      throw new SparkError("NOT_FOUND", `No scene object named "${options.name}".`);
    }
    instanceId = String(exact.instanceId);
  }
  if (!instanceId) {
    throw new SparkError("INVALID_ARGUMENT", "Pass instanceId or name.");
  }
  const object = await callSparkApi<Obj>(driver, "gameObject", "get", [instanceId]);
  const components = asArray(await callSparkApi(driver, "component", "list", [instanceId]));
  const result: Obj = {
    instanceId,
    object,
    components: components.map((c) => ({ ref: c.ref, type: c.type, enabled: c.enabled, scriptId: c.scriptId })),
  };
  if (options.component) {
    const hit = components.find((c) => String(c.type).toLowerCase() === options.component!.toLowerCase());
    if (!hit) {
      throw new SparkError("NOT_FOUND", `Component "${options.component}" is not on ${instanceId}.`, {
        components: components.map((c) => c.type),
      });
    }
    result.component = { type: hit.type, ref: hit.ref, properties: await callSparkApi(driver, "component", "get", [hit.ref]) };
  }
  return result;
}

export async function listLibraryAssets(
  driver: DomDriver,
  options: { folderGuid?: string; query?: string; limit?: number } = {},
): Promise<Obj> {
  const limit = clampLimit(options.limit, 200, 1000);
  if (options.query) {
    const rows = asArray(await callSparkApi(driver, "asset", "searchLibrary", [options.query, 0, limit]));
    return { query: options.query, count: rows.length, assets: rows.map(compactAsset) };
  }
  const rows = asArray(await callSparkApi(driver, "asset", "children", [options.folderGuid ?? null, 0, limit]));
  const withPaths = await Promise.all(
    rows.map(async (row) => {
      const entry = compactAsset(row);
      return entry;
    }),
  );
  return { folderGuid: options.folderGuid ?? null, count: withPaths.length, assets: withPaths };
}

function compactAsset(row: Obj): Obj {
  return {
    guid: row.guid ?? row.assetGuid,
    name: row.name,
    type: row.type,
    isFolder: Boolean(row.isFolder),
    childCount: row.childCount,
    isFaulty: row.isFaulty || undefined,
  };
}

export async function listChecks(driver: DomDriver, options: { includeSpec?: boolean } = {}): Promise<Obj> {
  const checks = asArray(await callSparkApi(driver, "savedCheck", "getAll"));
  return {
    count: checks.length,
    checks: checks.map((c) => {
      const spec = c.spec && typeof c.spec === "object" ? (c.spec as Obj) : undefined;
      const steps = spec && Array.isArray(spec.steps) ? (spec.steps as unknown[]) : undefined;
      const entry: Obj = {
        name: c.name,
        protects: typeof c.protects === "string" ? c.protects.slice(0, 400) : c.protects,
        stepCount: steps?.length,
        savedAt: c.savedAt,
        sceneId: c.sceneId,
      };
      if (options.includeSpec) {
        entry.spec = c.spec;
      }
      return entry;
    }),
  };
}

export async function validateDraft(driver: DomDriver): Promise<Obj> {
  const validation = parseMaybeJson<Obj>(await callSparkApi(driver, "gameplay", "validateDraft"));
  const scriptErrors = asArray(await callSparkApi(driver, "observe", "errors").catch(() => []));
  return { validation, scriptErrorCount: scriptErrors.length, scriptErrors };
}

export async function listSaveData(
  driver: DomDriver,
  options: { prefix?: string; includeValues?: boolean } = {},
): Promise<Obj> {
  const entries = asArray(await callSparkApi(driver, "saveData", "getSaveDataEntries"));
  const filtered = entries.filter((e) => !options.prefix || String(e.key ?? "").startsWith(options.prefix));
  return {
    count: filtered.length,
    totalCount: entries.length,
    entries: filtered.map((e) => ({
      kind: e.kind,
      key: e.key,
      sizeBytes: e.sizeBytes,
      value: options.includeValues === false ? undefined : typeof e.value === "string" ? e.value.slice(0, 500) : e.value,
    })),
  };
}

export async function getPublishState(driver: DomDriver): Promise<Obj> {
  const [state, jobs] = await Promise.all([
    callSparkApi<Obj>(driver, "draft", "publishState"),
    callSparkApi<unknown>(driver, "draft", "publishActiveJobs").catch(() => undefined),
  ]);
  return { ...state, activeJobs: jobs === undefined ? undefined : asArray(jobs) };
}

export async function listCheckpoints(
  driver: DomDriver,
  options: { limit?: number; includeMarkers?: boolean } = {},
): Promise<Obj> {
  const limit = clampLimit(options.limit, 25, 200);
  const history = parseMaybeJson<Obj>(await callSparkApi(driver, "changeHistory", "list", [null, limit]));
  const entries = asArray(history?.entries ?? history);
  const result: Obj = {
    enabled: history?.enabled,
    head: history?.head,
    hasMore: history?.hasMore,
    count: entries.length,
    entries: entries.map((e) => ({
      position: e.position,
      timestamp: typeof e.timestampMs === "number" ? new Date(e.timestampMs).toISOString() : undefined,
      actor: e.actor && typeof e.actor === "object" ? (e.actor as Obj).kind : undefined,
      stepLabel: e.stepLabel,
      span: e.span && typeof e.span === "object" ? (e.span as Obj).name : undefined,
      restoredFromPosition: e.restoredFromPosition ?? undefined,
    })),
  };
  if (options.includeMarkers ?? true) {
    const markers = parseMaybeJson<Obj>(await callSparkApi(driver, "changeHistory", "listMarkers").catch(() => undefined));
    const list = asArray(markers?.markers ?? markers);
    result.markerCount = list.length;
    result.markers = list.map((m) => ({
      id: m.id,
      kind: m.kind,
      name: m.name,
      position: m.position,
      createdAt: typeof m.createdAtMs === "number" ? new Date(m.createdAtMs).toISOString() : undefined,
    }));
  }
  return result;
}

export async function getSparkConsole(driver: DomDriver, options: { level?: "error" | "warning" | "log" } = {}): Promise<Obj> {
  const entries = asArray(await callSparkApi(driver, "observe", "console"));
  const norm = entries.map((e) => ({
    level: String(e.level ?? "log"),
    message: String(e.message ?? ""),
    source: e.source,
    count: typeof e.count === "number" ? e.count : 1,
  }));
  const filtered = options.level ? norm.filter((e) => e.level === options.level) : norm;
  const sum = (level: string) => norm.filter((e) => e.level === level).reduce((acc, e) => acc + e.count, 0);
  return {
    errorCount: sum("error"),
    warningCount: sum("warning"),
    uniqueEntries: norm.length,
    entries: filtered,
  };
}

export interface AgentControlsReport {
  agentBusy: boolean;
  controls: Record<string, string | undefined>;
  pendingApprovals: Array<{ id: string; label: string }>;
  composerFileInputs: number;
  buttons: string[];
}

const APPROVAL_LABEL = /^(approve|allow|accept|continue|confirm|apply|let spark test( it)?|run playtest)\b/i;

function labelOf(element: DomElementSnapshot): string {
  return (element.ariaLabel || element.name || element.text || "").replace(/\s+/g, " ").trim();
}

export function readAgentControls(snapshot: PageSnapshot, fileInputCount = 0): AgentControlsReport {
  const visible = snapshot.elements.filter((e) => e.visible && !e.inTranscript);
  const labels = visible.map(labelOf).filter(Boolean);
  const find = (pattern: RegExp) => labels.find((label) => pattern.test(label));
  // The Stop agent button stays in the DOM while idle (opacity 0, aria-hidden ancestor),
  // so "visible" alone is not proof of a running turn; the snapshot marks it visible when rendered.
  const stopVisible = visible.some((e) => /^stop( agent| generating)?$/i.test(labelOf(e)));
  const sendVisible = visible.some((e) => /^send$/i.test(labelOf(e)));
  const pending = visible
    .filter((e) => (e.tag === "button" || e.role === "button") && !e.disabled && APPROVAL_LABEL.test(labelOf(e)))
    .map((e) => ({ id: e.id, label: labelOf(e) }));
  return {
    agentBusy: stopVisible && !sendVisible,
    controls: {
      playtestMode: find(/^playtest mode/i),
      questions: find(/^no questions asked/i),
      model: find(/^model:/i),
      layout: find(/^layout:/i),
    },
    pendingApprovals: pending,
    composerFileInputs: fileInputCount,
    buttons: [...new Set(labels)].slice(0, 120),
  };
}

export async function getAgentControls(driver: DomDriver): Promise<AgentControlsReport> {
  const snapshot = await driver.snapshot();
  let fileInputs = 0;
  try {
    const count = await driver.evaluate<number | undefined>(
      "document.querySelectorAll(\"input[type='file']\").length",
    );
    fileInputs = typeof count === "number" ? count : 0;
  } catch {
    fileInputs = 0;
  }
  return readAgentControls(snapshot, fileInputs);
}
