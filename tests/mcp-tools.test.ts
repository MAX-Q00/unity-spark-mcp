import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "../src/config.js";
import { FakeDomDriver } from "../src/dom/fake-driver.js";
import { createMcpServer } from "../src/mcp/server.js";
import { MCP_TOOL_NAMES } from "../src/mcp/tools.js";
import { loadDefaultProfile } from "../src/selectors/loader.js";
import { SparkRuntime } from "../src/spark/runtime.js";

async function withClient() {
  const dir = await mkdtemp(join(tmpdir(), "spark-mcp-"));
  const driver = new FakeDomDriver();
  const runtime = new SparkRuntime({
    config: loadRuntimeConfig({
      stateDir: dir,
      recordingDir: join(dir, "recordings"),
      procedureLogPath: join(dir, "procedure_log.md"),
    }),
    driver,
    profile: loadDefaultProfile(),
  });
  const server = createMcpServer(runtime);
  const client = new Client({ name: "test-client", version: "0.0.1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, runtime, driver };
}

describe("MCP tool registration", () => {
  it("registers the full Spark toolset against a mocked page", async () => {
    const { client } = await withClient();
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    expect(names).toEqual([...MCP_TOOL_NAMES].sort());
  });

  it("returns status from the mocked Playwright page", async () => {
    const { client } = await withClient();
    const result = await client.callTool({ name: "spark_status", arguments: {} });
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content.find((item) => item && typeof item === "object" && "type" in item && item.type === "text");
    expect(text && typeof text === "object" && "text" in text ? String(text.text) : "").toContain("51000");
  });

  it("sends a prompt through the mocked composer", async () => {
    const { client, driver } = await withClient();
    const result = await client.callTool({
      name: "spark_send_prompt",
      arguments: { prompt: "Add floating platforms", waitForCompletion: false, trackCredits: true },
    });
    expect(result.isError).not.toBe(true);
    expect(driver.fills.some((fill) => fill.text.includes("floating platforms"))).toBe(true);
    expect(driver.clicks).toContain("send");
  });
});
