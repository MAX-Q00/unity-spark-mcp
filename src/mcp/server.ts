import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadRuntimeConfig, type RuntimeConfigInput } from "../config.js";
import { log } from "../logger.js";
import { SparkRuntime } from "../spark/runtime.js";
import { PACKAGE_NAME, PACKAGE_VERSION } from "../version.js";
import { createToolDefinitions } from "./tools.js";

export interface CreateServerOptions extends RuntimeConfigInput {
  runtime?: SparkRuntime;
}

export function createSparkRuntime(options: CreateServerOptions = {}): SparkRuntime {
  if (options.runtime) {
    return options.runtime;
  }
  return new SparkRuntime({ config: loadRuntimeConfig(options) });
}

export function createMcpServer(runtime: SparkRuntime): McpServer {
  const server = new McpServer({
    name: PACKAGE_NAME,
    version: PACKAGE_VERSION,
  });

  for (const tool of createToolDefinitions(runtime)) {
    server.registerTool(
      tool.name,
      {
        title: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
      async (args) => {
        try {
          const data = await tool.handler((args ?? {}) as Record<string, unknown>);
          return {
            content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            isError: true,
            content: [{ type: "text" as const, text: JSON.stringify({ error: message }, null, 2) }],
          };
        }
      },
    );
  }

  return server;
}

export async function serveStdio(options: CreateServerOptions = {}): Promise<void> {
  const runtime = createSparkRuntime(options);
  const server = createMcpServer(runtime);
  const transport = new StdioServerTransport();
  log.info("Starting unity-spark-mcp stdio server");
  await server.connect(transport);
}
