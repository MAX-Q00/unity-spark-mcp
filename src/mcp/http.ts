import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { log } from "../logger.js";
import type { SparkRuntime } from "../spark/runtime.js";
import { createMcpServer } from "./server.js";

export async function serveHttp(runtime: SparkRuntime, port: number): Promise<void> {
  const transports = new Map<string, StreamableHTTPServerTransport>();

  const httpServer = createServer(async (req, res) => {
    const path = req.url?.split("?")[0];
    if (!path || (path !== "/mcp" && path !== "/sse" && path !== "/")) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }

    const sessionId = req.headers["mcp-session-id"];
    const existing = typeof sessionId === "string" ? transports.get(sessionId) : undefined;
    if (existing) {
      await existing.handleRequest(req, res);
      return;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
    });
    const server = createMcpServer(runtime);
    await server.connect(transport);
    transport.onclose = () => {
      if (transport.sessionId) {
        transports.delete(transport.sessionId);
      }
    };
    await transport.handleRequest(req, res);
    if (transport.sessionId) {
      transports.set(transport.sessionId, transport);
    }
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(port, "127.0.0.1", () => {
      log.info(`MCP Streamable HTTP listening on http://127.0.0.1:${port}/mcp`);
      resolve();
    });
  });
}
