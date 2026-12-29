import { timingSafeEqual } from "node:crypto";

import { Schema } from "effect";

import { VERSION } from "../instance/instance";
import { messageOf } from "../refusal";
import type { Tool } from "./provider";

/** Runs one of our tools for an agent, and answers in the form MCP uses. */
export async function callTool(tool: Tool, input: unknown) {
  let result;
  try {
    result = await tool.run(Schema.decodeUnknownSync(tool.input)(input));
  } catch (error) {
    result = { ok: false, text: messageOf(error), pictures: [] };
  }
  return {
    isError: !result.ok,
    content: [
      { type: "text" as const, text: result.text },
      ...(result.pictures ?? []).map(({ type, data }) => ({
        type: "image" as const,
        data,
        mimeType: type,
      })),
    ],
  };
}

interface Call {
  id?: string | number;
  method?: string;
  params?: { name?: string; arguments?: unknown; protocolVersion?: string };
}

const describe = ({ name, description, input }: Tool) => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(input);
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties: {},
      ...schema,
      ...(Object.keys(definitions).length > 0 && { $defs: definitions }),
    },
  };
};

/** Offers our tools to an agent that runs as its own program. Only who knows the secret can call them. */
export function serveTools(tools: Tool[]) {
  const secret = `Bearer ${crypto.randomUUID()}${crypto.randomUUID()}`;
  const known = (given: string | null) =>
    given?.length === secret.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(secret));

  const answer = async ({ method, params }: Call) => {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "Chat Studio", version: VERSION },
        };
      case "ping":
        return {};
      case "tools/list":
        return { tools: tools.map(describe) };
      case "tools/call": {
        const tool = tools.find(({ name }) => name === params?.name);
        if (tool) return callTool(tool, params?.arguments ?? {});
      }
    }
    return null;
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      if (!known(request.headers.get("authorization")))
        return new Response("Not allowed", { status: 401 });
      if (request.method !== "POST")
        return new Response(null, { status: 405, headers: { allow: "POST" } });
      const call = (await request.json().catch(() => ({}))) as Call;
      if (call.id === undefined) return new Response(null, { status: 202 });
      let beat: Timer;
      return new Response(
        new ReadableStream<string>({
          async start(stream) {
            // A tool may wait hours for a person. Without a sign of life the agent would hang up.
            beat = setInterval(
              () => stream.enqueue(": still here\n\n"),
              15_000,
            );
            const result = await answer(call);
            clearInterval(beat);
            const reply = {
              jsonrpc: "2.0",
              id: call.id,
              ...(result
                ? { result }
                : {
                    error: { code: -32601, message: "There is no such thing." },
                  }),
            };
            try {
              stream.enqueue(
                `event: message\ndata: ${JSON.stringify(reply)}\n\n`,
              );
              stream.close();
            } catch {
              // The agent stopped waiting.
            }
          },
          cancel: () => clearInterval(beat),
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    headers: { Authorization: secret },
    close: () => server.stop(true),
  };
}
