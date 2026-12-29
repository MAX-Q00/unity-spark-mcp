import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, unlink } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { DomDriver } from "../dom/types.js";
import { SparkError, errorMessage } from "../errors.js";
import { callSparkApi, parseMaybeJson } from "./api.js";
import { deleteSaveEntry, isTestSaveKey } from "./controls.js";
import { parseSparkUrl } from "./urls.js";

type Obj = Record<string, unknown>;
type Comparison = "semantic" | "exact";

export interface SaveEntry {
  kind: string;
  key: string;
  value: unknown;
}

export interface SaveScope {
  prefix?: string;
  keys?: string[];
}

interface SaveProject {
  origin: string | null;
  orgId: string | null;
  draftId: string | null;
  projectId: string | null;
}

interface SaveSnapshotData {
  format: "unity-spark-mcp/save-snapshot";
  version: 1;
  createdAt: string;
  project: SaveProject;
  scope: SaveScope;
  protectedKeys: string[];
  entries: SaveEntry[];
}

export interface SnapshotSaveOptions extends SaveScope {
  outputPath?: string;
  protectedKeys?: string[];
}

export interface DiffSaveOptions {
  snapshotPath: string;
  comparison?: Comparison;
  protectedKeys?: string[];
  includeValues?: boolean;
}

export interface RestoreSaveOptions {
  snapshotPath: string;
  /** Newly added keys to remove. Each must also appear in allowKeys. */
  keys: string[];
  confirm?: boolean;
  allowKeys?: string[];
  allowProtected?: boolean;
  comparison?: Comparison;
  protectedKeys?: string[];
}

function isObj(value: unknown): value is Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function entryId(kind: string, key: string): string {
  return JSON.stringify([kind, key]);
}

function snapshotDir(stateDir: string): string {
  return resolve(stateDir, "save-snapshots");
}

function resolveSnapshotPath(path: string, stateDir: string): string {
  if (typeof path !== "string" || !path.trim()) {
    throw new SparkError("INVALID_ARGUMENT", "A snapshot file path is required.");
  }
  if (extname(path).toLowerCase() !== ".json") {
    throw new SparkError("INVALID_ARGUMENT", "Save snapshot files must have a .json extension.");
  }
  return isAbsolute(path) ? resolve(path) : resolve(snapshotDir(stateDir), path);
}

function generatedPath(stateDir: string, label: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return join(snapshotDir(stateDir), `${label}-${stamp}-${randomUUID()}.json`);
}

function validateScope(scope: SaveScope): SaveScope {
  const out: SaveScope = {};
  if (scope.prefix !== undefined) {
    if (typeof scope.prefix !== "string") throw new SparkError("INVALID_ARGUMENT", "prefix must be a string.");
    if (scope.prefix) out.prefix = scope.prefix;
  }
  if (scope.keys !== undefined) {
    if (!Array.isArray(scope.keys) || scope.keys.length === 0 || scope.keys.some((k) => typeof k !== "string" || !k)) {
      throw new SparkError("INVALID_ARGUMENT", "keys must be a non-empty list of exact save keys.");
    }
    if (out.prefix !== undefined) {
      throw new SparkError("INVALID_ARGUMENT", "Pass either prefix or keys, not both.");
    }
    out.keys = [...new Set(scope.keys)];
  }
  return out;
}

function inScope(entry: SaveEntry, scope: SaveScope): boolean {
  if (scope.keys) return scope.keys.includes(entry.key);
  return !scope.prefix || entry.key.startsWith(scope.prefix);
}

function normalizeEntries(value: unknown, code: string): SaveEntry[] {
  if (!Array.isArray(value)) {
    throw new SparkError(code, "Save data is not a list of entries; refusing to use incomplete save data.");
  }
  const seen = new Set<string>();
  const result: SaveEntry[] = [];
  for (const item of value) {
    if (!isObj(item) || typeof item.key !== "string" || !Object.hasOwn(item, "value") || item.value === undefined ||
        (item.kind !== undefined && item.kind !== null && typeof item.kind !== "string")) {
      throw new SparkError(code, "Save data contains an unrecognized entry; refusing to use incomplete save data.");
    }
    const kind = typeof item.kind === "string" ? item.kind : "kv";
    const id = entryId(kind, item.key);
    if (seen.has(id)) {
      throw new SparkError(code, "Duplicate save entry kind=" + kind + " key=" + JSON.stringify(item.key) + ".");
    }
    seen.add(id);
    result.push({ kind, key: item.key, value: item.value });
  }
  return result;
}

/** Read full values directly: listSaveData truncates strings for display. */
async function readEntries(driver: DomDriver, scope: SaveScope): Promise<SaveEntry[]> {
  const raw = parseMaybeJson<unknown>(await callSparkApi(driver, "saveData", "getSaveDataEntries"));
  let list: unknown = raw;
  if (isObj(raw)) {
    if (raw.hasMore === true || raw.truncated === true) {
      throw new SparkError("SPARK_API_ERROR", "Unity Spark returned partial save data; refusing to use it.");
    }
    for (const key of ["items", "entries", "checks", "objects", "results", "children"]) {
      if (Array.isArray(raw[key])) {
        list = raw[key];
        break;
      }
    }
  }
  return normalizeEntries(list, "SPARK_API_ERROR").filter((e) => inScope(e, scope));
}

function projectOf(driver: DomDriver): SaveProject {
  const url = driver.url();
  const ids = parseSparkUrl(url);
  let origin: string | null = null;
  try {
    origin = new URL(url).origin;
  } catch {
    // Keep unknown origins as null.
  }
  return {
    origin,
    orgId: ids.orgId ?? null,
    draftId: ids.draftId ?? null,
    projectId: ids.projectId ?? null,
  };
}

function sameProject(a: SaveProject, b: SaveProject): boolean {
  return a.origin === b.origin && a.orgId === b.orgId && a.draftId === b.draftId && a.projectId === b.projectId;
}

function hasProjectId(project: SaveProject): boolean {
  return Boolean(project.draftId || (project.projectId && project.projectId !== "editor"));
}

async function readStable(driver: DomDriver, scope: SaveScope, expected?: SaveProject) {
  const project = projectOf(driver);
  const check = () => {
    const current = projectOf(driver);
    if (!sameProject(project, current) || (expected && !sameProject(expected, current))) {
      throw new SparkError("INVALID_ARGUMENT", "The open Unity Spark project does not match the save snapshot. Open the original project and try again.", {
        snapshotProject: expected ?? project,
        currentProject: current,
      });
    }
  };
  check();
  const entries = await readEntries(driver, scope);
  check();
  return { project, entries, check };
}

function stringList(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v)) {
    throw new SparkError("INVALID_ARGUMENT", `${name} must be a list of non-empty strings.`);
  }
  return [...new Set(value as string[])];
}

function digest(data: SaveSnapshotData): string {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

function isProtected(key: string, extra: readonly string[]): boolean {
  return extra.includes(key) || !isTestSaveKey(key);
}

async function writeSnapshot(path: string, data: SaveSnapshotData): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  let handle;
  try {
    handle = await open(path, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new SparkError("INVALID_ARGUMENT", `Snapshot file already exists: ${path}. Choose another path; snapshots are never overwritten.`);
    }
    throw error;
  }
  try {
    await handle.writeFile(JSON.stringify({ ...data, sha256: digest(data) }, null, 2) + "\n", "utf8");
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(path).catch(() => undefined);
    throw error;
  }
}

export async function snapshotSaveData(driver: DomDriver, stateDir: string, options: SnapshotSaveOptions = {}) {
  const scope = validateScope(options);
  const protectedKeys = stringList(options.protectedKeys, "protectedKeys");
  const path = options.outputPath !== undefined
    ? resolveSnapshotPath(options.outputPath, stateDir)
    : generatedPath(stateDir, "saves");
  const state = parseMaybeJson<unknown>(await callSparkApi(driver, "app", "getAppState").catch(() => null));
  const { project, entries } = await readStable(driver, scope);
  const data: SaveSnapshotData = {
    format: "unity-spark-mcp/save-snapshot",
    version: 1,
    createdAt: new Date().toISOString(),
    project,
    scope,
    protectedKeys,
    entries,
  };
  await writeSnapshot(path, data);
  const warnings: string[] = [];
  if (isObj(state) && state.isPlaying === true) {
    warnings.push("The game is in Play mode and may still be writing save data. Stop Play for a stable snapshot.");
  }
  if (!hasProjectId(project)) {
    warnings.push("The editor URL does not identify a project; make sure later comparisons use the same project.");
  }
  return {
    snapshotPath: path,
    createdAt: data.createdAt,
    count: entries.length,
    scope,
    entries: entries.map((e) => ({ kind: e.kind, key: e.key, protected: isProtected(e.key, protectedKeys) })),
    ...(warnings.length ? { warnings } : {}),
  };
}

async function loadSnapshot(path: string, stateDir: string): Promise<{ path: string; data: SaveSnapshotData }> {
  const full = resolveSnapshotPath(path, stateDir);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(full, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new SparkError("NOT_FOUND", `Save snapshot not found: ${full}`);
    }
    throw new SparkError("INVALID_ARGUMENT", `Could not read save snapshot ${full}: ${errorMessage(error)}`);
  }
  const invalid = () => new SparkError("INVALID_ARGUMENT", `${basename(full)} is not a valid or intact save snapshot created by spark_snapshot_save_data.`);
  if (!isObj(parsed) || parsed.format !== "unity-spark-mcp/save-snapshot" || parsed.version !== 1 ||
      typeof parsed.createdAt !== "string" || !isObj(parsed.project) || !isObj(parsed.scope) ||
      !Array.isArray(parsed.protectedKeys) || parsed.protectedKeys.some((k) => typeof k !== "string")) {
    throw invalid();
  }
  const p = parsed.project;
  for (const key of ["origin", "orgId", "draftId", "projectId"]) {
    if (!(p[key] === null || typeof p[key] === "string")) throw invalid();
  }
  let data: SaveSnapshotData;
  try {
    const scope = validateScope(parsed.scope as SaveScope);
    const entries = normalizeEntries(parsed.entries, "INVALID_ARGUMENT");
    if (entries.some((e) => !inScope(e, scope))) throw invalid();
    data = {
      format: "unity-spark-mcp/save-snapshot",
      version: 1,
      createdAt: parsed.createdAt,
      project: {
        origin: p.origin as string | null,
        orgId: p.orgId as string | null,
        draftId: p.draftId as string | null,
        projectId: p.projectId as string | null,
      },
      scope,
      protectedKeys: parsed.protectedKeys as string[],
      entries,
    };
  } catch {
    throw invalid();
  }
  if (parsed.sha256 !== digest(data)) throw invalid();
  return { path: full, data };
}

/** Normalize a JSON number without losing precision or collapsing distinct large integers. */
function canonicalNumber(token: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!match) throw new Error("Invalid JSON number");
  const fraction = match[3] ?? "";
  let digits = (match[2]! + fraction).replace(/^0+/, "");
  if (!digits) return match[1] ? "-0" : "0";
  const trimmed = digits.replace(/0+$/, "");
  const trailing = digits.length - trimmed.length;
  digits = trimmed;
  const exponent = BigInt(match[4] ?? "0") - BigInt(fraction.length) + BigInt(trailing);
  return `${match[1]}${digits}e${exponent}`;
}

/** Canonical form of a JSON document. Duplicate object keys fall back to exact comparison. */
function canonicalJson(text: string): string {
  JSON.parse(text);
  let pos = 0;
  const ws = () => {
    while (pos < text.length && /[ \t\n\r]/.test(text[pos]!)) pos += 1;
  };
  const str = (): string => {
    const start = pos;
    pos += 1;
    while (pos < text.length) {
      const ch = text[pos++];
      if (ch === "\\") pos += 1;
      else if (ch === '"') break;
    }
    return JSON.parse(text.slice(start, pos)) as string;
  };
  const value = (): unknown => {
    ws();
    const ch = text[pos];
    if (ch === "{") {
      pos += 1;
      ws();
      const fields = new Map<string, unknown>();
      if (text[pos] === "}") {
        pos += 1;
        return ["object", []];
      }
      while (true) {
        ws();
        const key = str();
        if (fields.has(key)) throw new Error("Duplicate JSON key");
        ws();
        pos += 1; // colon
        fields.set(key, value());
        ws();
        if (text[pos++] === "}") break;
      }
      return ["object", [...fields.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))];
    }
    if (ch === "[") {
      pos += 1;
      ws();
      const items: unknown[] = [];
      if (text[pos] === "]") {
        pos += 1;
        return ["array", items];
      }
      while (true) {
        items.push(value());
        ws();
        if (text[pos++] === "]") break;
      }
      return ["array", items];
    }
    if (ch === '"') return ["string", str()];
    const start = pos;
    while (pos < text.length && !/[\s,\]}]/.test(text[pos]!)) pos += 1;
    const token = text.slice(start, pos);
    if (token === "true" || token === "false" || token === "null") return [token];
    return ["number", canonicalNumber(token)];
  };
  return JSON.stringify(value());
}

function structured(value: unknown): boolean {
  return value !== null && typeof value === "object";
}

/** JSON objects and arrays ignore object field order and insignificant whitespace; array order still matters. */
export function compareSaveValues(a: unknown, b: unknown, comparison: Comparison = "semantic"): "identical" | "equivalent" | "changed" {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  if (left === right) return "identical";
  if (comparison === "exact") return "changed";
  let l: string;
  let r: string;
  if (typeof a === "string" && typeof b === "string") {
    if (!/^\s*[\[{]/.test(a) || !/^\s*[\[{]/.test(b)) return "changed";
    l = a;
    r = b;
  } else if (structured(a) && structured(b)) {
    l = left;
    r = right;
  } else {
    return "changed";
  }
  try {
    return canonicalJson(l) === canonicalJson(r) ? "equivalent" : "changed";
  } catch {
    return "changed";
  }
}

function preview(value: unknown): unknown {
  if (typeof value === "string") return value.length > 500 ? value.slice(0, 500) + "…" : value;
  if (structured(value)) {
    const text = JSON.stringify(value);
    return text.length > 500 ? text.slice(0, 500) + "…" : value;
  }
  return value;
}

interface SaveChange {
  kind: string;
  key: string;
  change: "added" | "removed" | "changed";
  protected: boolean;
  before: unknown;
  after: unknown;
}

type RestoreItem =
  | { action: "delete"; kind: string; key: string; protected: boolean; method: "spark_restore_save_data" }
  | { action: "write"; kind: string; key: string; protected: boolean; value: unknown; method: "manual" };

function computeDiff(snapshot: SaveSnapshotData, current: SaveEntry[], comparison: Comparison, extraProtected: string[]) {
  const before = new Map(snapshot.entries.map((e) => [entryId(e.kind, e.key), e]));
  const after = new Map(current.map((e) => [entryId(e.kind, e.key), e]));
  const protectedKeys = [...new Set([...snapshot.protectedKeys, ...extraProtected])];
  const changes: SaveChange[] = [];
  const equivalent: Array<{ kind: string; key: string }> = [];
  let unchanged = 0;
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id);
    const b = after.get(id);
    const entry = (a ?? b)!;
    const base = { kind: entry.kind, key: entry.key, protected: isProtected(entry.key, protectedKeys) };
    if (!a) {
      changes.push({ ...base, change: "added", before: undefined, after: b!.value });
    } else if (!b) {
      changes.push({ ...base, change: "removed", before: a.value, after: undefined });
    } else {
      const result = compareSaveValues(a.value, b.value, comparison);
      if (result === "changed") {
        changes.push({ ...base, change: "changed", before: a.value, after: b.value });
      } else {
        unchanged += 1;
        if (result === "equivalent") equivalent.push({ kind: entry.kind, key: entry.key });
      }
    }
  }
  const restorePlan: RestoreItem[] = changes.map((c) => c.change === "added"
    ? { action: "delete", kind: c.kind, key: c.key, protected: c.protected, method: "spark_restore_save_data" }
    : { action: "write", kind: c.kind, key: c.key, protected: c.protected, value: c.before, method: "manual" });
  return { changes, equivalent, unchanged, restorePlan };
}

function checkComparison(comparison: unknown): Comparison {
  if (comparison === undefined) return "semantic";
  if (comparison !== "semantic" && comparison !== "exact") {
    throw new SparkError("INVALID_ARGUMENT", 'comparison must be "semantic" or "exact".');
  }
  return comparison;
}

export async function diffSaveData(driver: DomDriver, stateDir: string, options: DiffSaveOptions) {
  const comparison = checkComparison(options.comparison);
  const extra = stringList(options.protectedKeys, "protectedKeys");
  const { path, data } = await loadSnapshot(options.snapshotPath, stateDir);
  const { entries, project } = await readStable(driver, data.scope, data.project);
  const diff = computeDiff(data, entries, comparison, extra);
  const warnings: string[] = [];
  if (!hasProjectId(project)) {
    warnings.push("The editor URL does not identify a project; the snapshot's project could not be fully verified.");
  }
  return {
    snapshotPath: path,
    createdAt: data.createdAt,
    comparison,
    matches: diff.changes.length === 0,
    summary: {
      added: diff.changes.filter((c) => c.change === "added").length,
      removed: diff.changes.filter((c) => c.change === "removed").length,
      changed: diff.changes.filter((c) => c.change === "changed").length,
      unchanged: diff.unchanged,
      equivalent: diff.equivalent.length,
      protectedChanges: diff.changes.filter((c) => c.protected).length,
    },
    changes: diff.changes.map((c) => ({
      kind: c.kind,
      key: c.key,
      change: c.change,
      protected: c.protected,
      ...(options.includeValues === false ? {} : {
        ...(c.change !== "added" ? { snapshotValue: preview(c.before) } : {}),
        ...(c.change !== "removed" ? { currentValue: preview(c.after) } : {}),
      }),
    })),
    equivalent: diff.equivalent,
    restorePlan: diff.restorePlan.map((item) => {
      if (options.includeValues === false && item.action === "write") {
        const { value: _value, ...rest } = item;
        return rest;
      }
      return item;
    }),
    notes: diff.restorePlan.some((item) => item.action === "write")
      ? ["This MCP has no direct Unity Spark save-value write. Write the listed original values manually or through the game only after explicit user approval, then run this diff again. Full original values are stored in the snapshot file."]
      : [],
    ...(warnings.length ? { warnings } : {}),
  };
}

/** Validate destructive-operation guards before connecting to the browser. */
export function assertRestoreRequested(options: RestoreSaveOptions): void {
  if (options.confirm !== true) {
    throw new SparkError("CONFIRM_REQUIRED", "Refusing to restore save data: pass confirm: true. This deletes selected save entries created after the snapshot.");
  }
  const keys = stringList(options.keys, "keys");
  if (!keys.length) {
    throw new SparkError("INVALID_ARGUMENT", "keys must list the newly added save entries to remove.");
  }
  const allow = stringList(options.allowKeys, "allowKeys");
  const missing = keys.filter((key) => !allow.includes(key));
  if (missing.length) {
    throw new SparkError("INVALID_ARGUMENT", "Refusing to restore save data: every selected key must be listed in allowKeys.", { missing });
  }
}

/**
 * Remove selected entries that were created after the snapshot, through the existing
 * guarded deleteSaveEntry path. The Spark write bridge cannot write save values.
 */
export async function restoreSaveData(driver: DomDriver, stateDir: string, options: RestoreSaveOptions) {
  assertRestoreRequested(options);
  const comparison = checkComparison(options.comparison);
  const keys = stringList(options.keys, "keys");
  const { path, data } = await loadSnapshot(options.snapshotPath, stateDir);
  if (!hasProjectId(data.project)) {
    throw new SparkError("INVALID_ARGUMENT", "Refusing to restore: the snapshot does not identify its Unity Spark project. Use spark_diff_save_data and, after checking the project, spark_delete_save_entry.");
  }
  async function assertStopped(): Promise<void> {
    const state = parseMaybeJson<unknown>(await callSparkApi(driver, "app", "getAppState"));
    if (!isObj(state) || typeof state.isPlaying !== "boolean") {
      throw new SparkError("SPARK_API_UNAVAILABLE", "Could not verify that Unity Spark is out of Play mode.");
    }
    if (state.isPlaying) {
      throw new SparkError("INVALID_ARGUMENT", "Refusing to restore save data while the game is in Play mode. Stop Play first.");
    }
  }
  await assertStopped();
  const current = await readStable(driver, data.scope, data.project);
  const extraProtected = stringList(options.protectedKeys, "protectedKeys");
  const diff = computeDiff(data, current.entries, comparison, extraProtected);
  const selected: SaveChange[] = [];
  const skipped: string[] = [];
  for (const key of keys) {
    const found = diff.changes.filter((c) => c.key === key);
    if (!found.length) {
      const known = current.entries.some((e) => e.key === key) || data.entries.some((e) => e.key === key);
      if (!known) throw new SparkError("NOT_FOUND", `Save key "${key}" is not present in the snapshot or current save data.`);
      skipped.push(key);
      continue;
    }
    for (const change of found) {
      if (change.change !== "added") {
        throw new SparkError("SPARK_API_BLOCKED", `Save key "${key}" (kind=${change.kind}) requires writing its original value. This tool can only remove entries created after the snapshot; see the restore plan from spark_diff_save_data. No save data was changed.`);
      }
      if (!change.key.trim() || change.key.trim() !== change.key || !change.kind) {
        throw new SparkError("INVALID_ARGUMENT", "Refusing to delete a save entry whose key is blank or has surrounding whitespace, or whose kind is empty.");
      }
      if (change.protected && options.allowProtected !== true) {
        throw new SparkError("CONFIRM_REQUIRED", `Save entry "${key}" is protected. Pass allowProtected: true only after the user approves deleting it. No save data was changed.`, { key });
      }
      selected.push(change);
    }
  }

  if (!selected.length) {
    return { restored: diff.changes.length === 0, snapshotPath: path, deleted: [], skipped, backupPath: null, remaining: diff.restorePlan };
  }

  const backupPath = generatedPath(stateDir, "before-restore");
  await writeSnapshot(backupPath, {
    ...data,
    createdAt: new Date().toISOString(),
    protectedKeys: [...new Set([...data.protectedKeys, ...extraProtected])],
    entries: current.entries,
  });

  const deleted: Array<{ kind: string; key: string }> = [];
  try {
    for (const change of selected) {
      await assertStopped();
      const latest = await readStable(driver, data.scope, data.project);
      const entry = latest.entries.find((e) => e.kind === change.kind && e.key === change.key);
      if (!entry || compareSaveValues(entry.value, change.after, comparison) === "changed") {
        throw new SparkError("INVALID_ARGUMENT", `Save entry "${change.key}" changed during restoration. Review a new diff before trying again.`);
      }
      latest.check();
      const result = await deleteSaveEntry(driver, {
        key: change.key,
        kind: change.kind,
        confirm: true,
        allowKeys: options.allowKeys,
        allowProtected: options.allowProtected,
      });
      if (result.deleted !== true) {
        throw new SparkError("SPARK_API_ERROR", `Unity Spark did not delete save entry "${change.key}".`);
      }
      deleted.push({ kind: change.kind, key: change.key });
    }
    const final = await readStable(driver, data.scope, data.project);
    const remaining = computeDiff(data, final.entries, comparison, []).restorePlan;
    return { restored: remaining.length === 0, snapshotPath: path, deleted, skipped, backupPath, remaining };
  } catch (error) {
    const known = error instanceof SparkError;
    throw new SparkError(known ? error.code : "SPARK_API_ERROR", `Save restoration stopped: ${errorMessage(error)}`, {
      ...(known && error.details ? error.details : {}),
      deleted,
      backupPath,
      snapshotPath: path,
    });
  }
}
