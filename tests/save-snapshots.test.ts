import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "../src/config.js";
import { FakeDomDriver } from "../src/dom/fake-driver.js";
import { invokeTool } from "../src/mcp/tools.js";
import { loadDefaultProfile } from "../src/selectors/loader.js";
import { SparkRuntime } from "../src/spark/runtime.js";
import { compareSaveValues } from "../src/spark/save-snapshots.js";

interface Entry {
  kind: string;
  key: string;
  value: unknown;
}

class SaveDriver extends FakeDomDriver {
  saves: Entry[] = [
    { kind: "save", key: "player_account", value: '{"total":10,"level":2,"nested":{"a":1,"b":2}}' },
    { kind: "kv", key: "player_slots", value: "[1,2,3]" },
    { kind: "kv", key: "player_name", value: "old" },
    { kind: "kv", key: "test_counter", value: "1" },
  ];
  isPlaying = false;
  calls: string[] = [];
  overrideData?: { value: unknown };
  failDelete = false;

  constructor() {
    super({ url: "https://spark.unity.com/editor/?orgId=o1&draftId=d1", elements: [] });
  }

  override async evaluate<T>(fn: string): Promise<T> {
    const match = fn.match(/const req = (\{.*?\});\n/s);
    if (!match) return undefined as T;
    const req = JSON.parse(match[1]!) as { namespace: string; method: string; args: unknown[] };
    const key = req.namespace + "." + req.method;
    this.calls.push(key);
    switch (key) {
      case "app.getAppState":
        return { ok: true, value: { isPlaying: this.isPlaying } } as T;
      case "saveData.getSaveDataEntries":
        return { ok: true, value: this.overrideData ? this.overrideData.value : structuredClone(this.saves) } as T;
      case "saveData.deleteSaveDataEntry":
        if (this.failDelete) return { ok: false, code: "SPARK_API_ERROR", message: "delete failed" } as T;
        this.saves = this.saves.filter((s) => !(s.kind === req.args[0] && s.key === req.args[1]));
        return { ok: true, value: null } as T;
      default:
        return { ok: false, code: "SPARK_API_UNAVAILABLE", message: "missing " + key } as T;
    }
  }
}

let state: string;
let driver: SaveDriver;
let runtime: SparkRuntime;

beforeEach(async () => {
  state = await mkdtemp(join(tmpdir(), "spark-mcp-saves-"));
  driver = new SaveDriver();
  runtime = new SparkRuntime({
    config: loadRuntimeConfig({ stateDir: state, recordingDir: join(state, "rec"), procedureLogPath: join(state, "p.md") }),
    driver,
    profile: loadDefaultProfile(),
  });
});

afterEach(async () => {
  await rm(state, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await invokeTool(runtime, name, args);
  // Test helper reads dynamic MCP response payloads.
  return { isError: result.isError === true, body: JSON.parse(result.content[0]!.text) as any };
}

async function snapshot(args: Record<string, unknown> = {}): Promise<string> {
  const result = await call("spark_snapshot_save_data", args);
  expect(result.isError, JSON.stringify(result.body)).toBe(false);
  return result.body.snapshotPath as string;
}

const deletions = () => driver.calls.filter((c) => c === "saveData.deleteSaveDataEntry");

describe("save value comparison", () => {
  it("ignores nested object field order and JSON whitespace", () => {
    expect(compareSaveValues('{"total":10,"level":2,"nested":{"a":1,"b":2}}', '{ "level": 2, "nested": {"b":2,"a":1}, "total":10 }')).toBe("equivalent");
    expect(compareSaveValues('[{"a":1,"b":2}]', '[{"b":2,"a":1}]')).toBe("equivalent");
    expect(compareSaveValues({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe("equivalent");
    expect(compareSaveValues('{"n":1}', '{"n":1.0}')).toBe("equivalent");
  });

  it("detects changed values, types, and array order", () => {
    for (const [a, b] of [
      ['{"a":1}', '{"a":2}'],
      ['[1,2]', '[2,1]'],
      ['{"a":1}', '{"a":"1"}'],
      ['{"a":null}', '{}'],
      ['[]', '{}'],
      ['1', '1.0'],
      ['hello', 'hello '],
      ['{broken,a}', '{broken, a}'],
      ['{"n":9007199254740992}', '{"n":9007199254740993}'],
      ['{"a":1,"a":2}', '{"a":2,"a":2}'],
      ['{"__proto__":{"a":1}}', '{"__proto__":{"a":2}}'],
    ]) {
      expect(compareSaveValues(a, b), String(a) + " vs " + String(b)).toBe("changed");
    }
    expect(compareSaveValues('{"a":1}', { a: 1 })).toBe("changed");
  });

  it("handles escaped strings and supports exact comparison", () => {
    expect(compareSaveValues(JSON.stringify({ a: 'quote " slash \\ }', b: 1 }), JSON.stringify({ b: 1, a: 'quote " slash \\ }' }))).toBe("equivalent");
    expect(compareSaveValues('{"a":1,"b":2}', '{"b":2,"a":1}', "exact")).toBe("changed");
    expect(compareSaveValues("", "")).toBe("identical");
    expect(compareSaveValues(null, null)).toBe("identical");
  });
});

describe("spark_snapshot_save_data and spark_diff_save_data", () => {
  it("stores full values without changing the game and refuses to overwrite", async () => {
    const long = JSON.stringify({ text: "x".repeat(1500) });
    driver.saves.push({ kind: "save", key: "long_value", value: long });
    const first = await call("spark_snapshot_save_data", { outputPath: "before.json" });
    expect(first.isError).toBe(false);
    const path = first.body.snapshotPath as string;
    expect(path).toBe(join(state, "save-snapshots", "before.json"));
    const saved = await readFile(path, "utf8");
    expect(JSON.parse(saved).entries.find((e: Entry) => e.key === "long_value").value).toBe(long);
    expect(first.body.entries).toContainEqual({ kind: "save", key: "player_account", protected: true });
    expect(first.body.entries).toContainEqual({ kind: "kv", key: "test_counter", protected: false });
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);

    driver.saves = [];
    const overwrite = await call("spark_snapshot_save_data", { outputPath: "before.json" });
    expect(overwrite.isError).toBe(true);
    expect(await readFile(path, "utf8")).toBe(saved);
    expect(deletions()).toHaveLength(0);
  });

  it("reports semantic differences and a restore plan with protected keys", async () => {
    const path = await snapshot({ protectedKeys: ["new_progress"] });
    driver.saves[0]!.value = '{"nested":{"b":2,"a":1},"level":2,"total":10}';
    driver.saves[1]!.value = "[3,2,1]";
    driver.saves = driver.saves.filter((e) => e.key !== "player_name");
    driver.saves.push({ kind: "kv", key: "test_new", value: "created" });
    driver.saves.push({ kind: "save", key: "test_counter", value: "other kind" });

    const { body, isError } = await call("spark_diff_save_data", { snapshotPath: path });
    expect(isError).toBe(false);
    expect(body.matches).toBe(false);
    expect(body.summary).toEqual({ added: 2, removed: 1, changed: 1, unchanged: 2, equivalent: 1, protectedChanges: 2 });
    expect(body.equivalent).toEqual([{ kind: "save", key: "player_account" }]);
    expect(body.restorePlan).toEqual(expect.arrayContaining([
      { action: "write", kind: "kv", key: "player_slots", protected: true, value: "[1,2,3]", method: "manual" },
      { action: "write", kind: "kv", key: "player_name", protected: true, value: "old", method: "manual" },
      { action: "delete", kind: "kv", key: "test_new", protected: false, method: "spark_restore_save_data" },
    ]));

    driver.saves.push({ kind: "kv", key: "new_progress", value: "1" });
    driver.saves.find((e) => e.kind === "kv" && e.key === "test_counter")!.value = "2";
    const hidden = await call("spark_diff_save_data", { snapshotPath: path, includeValues: false, protectedKeys: ["test_counter"] });
    expect(hidden.body.changes).toContainEqual({ kind: "kv", key: "new_progress", change: "added", protected: true });
    expect(hidden.body.changes).toContainEqual({ kind: "kv", key: "test_counter", change: "changed", protected: true });
    expect(JSON.stringify(hidden.body)).not.toContain("snapshotValue");
    expect(hidden.body.restorePlan.every((item: Record<string, unknown>) => !("value" in item))).toBe(true);

    const exact = await call("spark_diff_save_data", { snapshotPath: path, comparison: "exact" });
    expect(exact.body.changes.some((c: Entry) => c.key === "player_account")).toBe(true);
    expect(deletions()).toHaveLength(0);
  });

  it("keeps the original scope and detects newly created scoped keys", async () => {
    const prefixed = await snapshot({ prefix: "player_" });
    const selected = await snapshot({ keys: ["test_counter", "future_key"] });
    driver.saves.push({ kind: "kv", key: "future_key", value: "x" });
    driver.saves.push({ kind: "kv", key: "unrelated", value: "x" });
    driver.saves.push({ kind: "kv", key: "player_new", value: "x" });
    const a = await call("spark_diff_save_data", { snapshotPath: prefixed });
    const b = await call("spark_diff_save_data", { snapshotPath: selected });
    expect(a.body.changes.map((c: Entry) => c.key)).toEqual(["player_new"]);
    expect(b.body.changes.map((c: Entry) => c.key)).toEqual(["future_key"]);
    expect((await call("spark_snapshot_save_data", { prefix: "player_", keys: ["test_counter"] })).body.error.code).toBe("INVALID_ARGUMENT");
  });

  it("fails closed for malformed data, corrupted snapshots, and another project", async () => {
    const path = await snapshot();
    for (const value of [null, {}, [{ kind: "kv", key: "missing_value" }], { entries: [], hasMore: true },
      [{ kind: "kv", key: "dup", value: "1" }, { kind: "kv", key: "dup", value: "2" }]]) {
      driver.overrideData = { value };
      expect((await call("spark_snapshot_save_data")).body.error.code).toBe("SPARK_API_ERROR");
      expect((await call("spark_diff_save_data", { snapshotPath: path })).body.error.code).toBe("SPARK_API_ERROR");
    }
    driver.overrideData = undefined;
    driver.urlValue = "https://spark.unity.com/editor/?orgId=o1&draftId=d2";
    expect((await call("spark_diff_save_data", { snapshotPath: path })).body.error.code).toBe("INVALID_ARGUMENT");
    driver.urlValue = "https://spark.unity.com/editor/?orgId=o1&draftId=d1";

    const saved = JSON.parse(await readFile(path, "utf8"));
    saved.entries.pop();
    await writeFile(path, JSON.stringify(saved));
    expect((await call("spark_diff_save_data", { snapshotPath: path })).body.error.code).toBe("INVALID_ARGUMENT");
    expect((await call("spark_diff_save_data", { snapshotPath: "absent.json" })).body.error.code).toBe("NOT_FOUND");
  });

  it("warns when taking a snapshot during Play mode", async () => {
    driver.isPlaying = true;
    const result = await call("spark_snapshot_save_data");
    expect(result.body.warnings.join(" ")).toMatch(/Play mode/);
  });
});

describe("spark_restore_save_data", () => {
  it("requires confirmation before touching the browser and enforces allowlists", async () => {
    const refused = await call("spark_restore_save_data", { snapshotPath: "before.json", keys: ["test_new"], allowKeys: ["test_new"] });
    expect(refused.body.error.code).toBe("CONFIRM_REQUIRED");
    expect(driver.calls).toHaveLength(0);

    const snapshotPath = await snapshot();
    driver.saves.push({ kind: "kv", key: "test_new", value: "1" });
    driver.saves.push({ kind: "kv", key: "new_progress", value: "2" });
    const noAllow = await call("spark_restore_save_data", { snapshotPath, keys: ["test_new"], confirm: true });
    expect(noAllow.body.error.code).toBe("INVALID_ARGUMENT");
    const keys = ["test_new", "new_progress"];
    const protectedResult = await call("spark_restore_save_data", { snapshotPath, keys, allowKeys: keys, confirm: true });
    expect(protectedResult.body.error.code).toBe("CONFIRM_REQUIRED");
    const extraProtected = await call("spark_restore_save_data", {
      snapshotPath, keys: ["test_new"], allowKeys: ["test_new"], confirm: true, protectedKeys: ["test_new"],
    });
    expect(extraProtected.body.error.code).toBe("CONFIRM_REQUIRED");
    expect(deletions()).toHaveLength(0);
  });

  it("removes selected new entries, backs up current data, and reports remaining manual writes", async () => {
    const snapshotPath = await snapshot();
    driver.saves[1]!.value = "[9]";
    driver.saves.push({ kind: "save", key: "new_progress", value: "2" });
    driver.saves.push({ kind: "kv", key: "another_entry", value: "keep" });

    const result = await call("spark_restore_save_data", {
      snapshotPath, keys: ["new_progress"], allowKeys: ["new_progress"], confirm: true, allowProtected: true,
    });
    expect(result.isError, JSON.stringify(result.body)).toBe(false);
    expect(result.body.restored).toBe(false);
    expect(result.body.deleted).toEqual([{ kind: "save", key: "new_progress" }]);
    expect(result.body.remaining.map((c: Entry) => c.key).sort()).toEqual(["another_entry", "player_slots"]);
    const backup = JSON.parse(await readFile(result.body.backupPath, "utf8"));
    expect(backup.entries).toContainEqual({ kind: "save", key: "new_progress", value: "2" });

    driver.saves = structuredClone(JSON.parse(await readFile(snapshotPath, "utf8")).entries);
    driver.saves.push({ kind: "kv", key: "test_new", value: "1" });
    const full = await call("spark_restore_save_data", { snapshotPath, keys: ["test_new"], allowKeys: ["test_new"], confirm: true });
    expect(full.body.restored).toBe(true);
    expect(full.body.remaining).toEqual([]);
  });

  it("refuses manual writes, Play mode, and different projects without partial changes", async () => {
    const snapshotPath = await snapshot();
    driver.saves.push({ kind: "kv", key: "test_new", value: "1" });
    driver.saves[1]!.value = "[4]";
    const args = { snapshotPath, keys: ["test_new"], allowKeys: ["test_new"], confirm: true, allowProtected: true };

    const manual = await call("spark_restore_save_data", {
      ...args, keys: ["test_new", "player_slots"], allowKeys: ["test_new", "player_slots"],
    });
    expect(manual.body.error.code).toBe("SPARK_API_BLOCKED");

    driver.isPlaying = true;
    expect((await call("spark_restore_save_data", args)).body.error.message).toMatch(/Play mode/);
    driver.isPlaying = false;
    driver.urlValue = "https://spark.unity.com/editor/?orgId=o1&draftId=d2";
    expect((await call("spark_restore_save_data", args)).body.error.code).toBe("INVALID_ARGUMENT");
    expect(deletions()).toHaveLength(0);
  });

  it("reports the backup if a deletion fails", async () => {
    const snapshotPath = await snapshot();
    driver.saves.push({ kind: "kv", key: "test_new", value: "1" });
    driver.failDelete = true;
    const result = await call("spark_restore_save_data", { snapshotPath, keys: ["test_new"], allowKeys: ["test_new"], confirm: true });
    expect(result.body.error.code).toBe("SPARK_API_ERROR");
    expect(result.body.error.details.deleted).toEqual([]);
    expect(typeof result.body.error.details.backupPath).toBe("string");
    expect(driver.saves.some((e) => e.key === "test_new")).toBe(true);
  });
});
