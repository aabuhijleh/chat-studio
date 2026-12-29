import { afterAll, expect, test } from "bun:test";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Schema } from "effect";

import { serveTools } from "../src/agents/mcp";
import type { Health } from "../src/agents/provider";
import { scratch } from "./kit";
import { scripted } from "./scripted-provider";
import { studio } from "./studio";

const SIGNED_OUT: Health = { state: "signedOut", problem: "Signed out." };
const MISSING: Health = { state: "missing", problem: "Not here." };
const READY: Health = { state: "ready", problem: null };
interface Reply {
  result?: Record<string, unknown>;
  error?: unknown;
}
const PAGE = "https://example.com/sign-in";

const folder = scratch();
afterAll(() => folder[Symbol.asyncDispose]());

/** A server with one agent, and a way to wait for what the page would show. */
async function setUp(options: Parameters<typeof scripted>[1]) {
  const it = await studio([scripted(async () => {}, options)]);
  const agent = async () => (await it.call("agents.list", {}))[0]!;
  return {
    ...it,
    agent,
    [Symbol.asyncDispose]: () => it.stop(),
    async at(step: string | null) {
      for (let i = 0; i < 400; i++) {
        const now = await agent();
        if ((now.setup?.at ?? null) === step) return now;
        await Bun.sleep(10);
      }
      throw new Error(
        `Never came to ${step}: ${JSON.stringify(await agent())}`,
      );
    },
  };
}

test("a sign-in shows its page, takes the code, and ends ready", async () => {
  let health = SIGNED_OUT;
  let given = "";
  await using it = await setUp({
    health: () => health,
    async signIn({ show, code }) {
      show({ url: PAGE, takesCode: true });
      given = await code;
      health = READY;
    },
  });
  expect(await it.agent()).toMatchObject({ state: "signedOut", models: [] });
  await it.call("agents.signIn", { id: "scripted" });
  expect((await it.at("browser")).setup).toEqual({
    at: "browser",
    url: PAGE,
    takesCode: true,
  });
  await it.call("agents.code", { id: "scripted", code: " 1234 " });
  expect(await it.at(null)).toMatchObject({ state: "ready" });
  expect(given).toBe("1234");
});

test("a sign-in that is cancelled stops, and another one can begin", async () => {
  let stopped = 0;
  await using it = await setUp({
    health: () => SIGNED_OUT,
    async signIn({ show, signal }) {
      show({ url: PAGE, takesCode: false });
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => {
          stopped++;
          reject(new Error("stopped"));
        }),
      );
    },
  });
  for (const round of [1, 2]) {
    await it.call("agents.signIn", { id: "scripted" });
    await it.at("browser");
    await it.call("agents.cancel", { id: "scripted" });
    expect(await it.at(null)).toMatchObject({ state: "signedOut" });
    expect(stopped).toBe(round);
  }
});

test("a sign-in that changes nothing, or gives no web page, says so", async () => {
  let url = PAGE;
  await using it = await setUp({
    health: () => SIGNED_OUT,
    signIn: async ({ show }) => show({ url, takesCode: false }),
  });
  await it.call("agents.signIn", { id: "scripted" });
  expect((await it.at("failed")).setup).toMatchObject({
    during: "signIn",
    problem: "Signed out.",
  });
  url = "javascript:alert(1)";
  await it.call("agents.signIn", { id: "scripted" });
  await Bun.sleep(50);
  expect((await it.at("failed")).setup).toMatchObject({
    problem: "Scripted gave no sign-in page.",
  });
});

test("an install runs the command of the agent, shows its words, and says why it failed", async () => {
  const installer = join(folder.path, "install.sh");
  const done = join(folder.path, "installed");
  const script = (body: string) => writeFileSync(installer, `${body}\n`);
  await using it = await setUp({
    installs: `cat "${installer}" | sh`,
    health: () => (Bun.file(done).size > 0 ? SIGNED_OUT : MISSING),
  });
  script(`echo "No network" >&2; exit 1`);
  await it.call("agents.install", { id: "scripted" });
  expect((await it.at("failed")).setup).toEqual({
    at: "failed",
    during: "install",
    problem: "No network",
  });
  script(`echo "Unpacking"; sleep 0.4; echo yes > "${done}"`);
  await it.call("agents.install", { id: "scripted" });
  await Bun.sleep(200);
  expect((await it.at("installing")).setup).toEqual({
    at: "installing",
    said: "Unpacking",
  });
  expect(await it.at(null)).toMatchObject({ state: "signedOut" });
  // A download that fails is a failed install, whatever the shell after it says.
  writeFileSync(done, "");
  unlinkSync(installer);
  await it.call("agents.install", { id: "scripted" });
  expect((await it.at("failed")).setup).toMatchObject({
    problem: expect.stringContaining("install.sh") as string,
  });
});

test("a new chat goes to an agent that is ready, whatever was saved", async () => {
  const it = await studio(
    [
      scripted(async () => {}, { id: "out", health: () => SIGNED_OUT }),
      scripted(async () => {}, { id: "in" }),
    ],
    { settings: { agent: { provider: "out", model: "only", effort: null } } },
  );
  const { chat } = await it.call("chats.create", { text: "Hello" });
  expect((await it.state(chat)).agent.provider).toBe("in");
  await it.stop();
});

test("our tools answer only who knows the secret", async () => {
  const tools = serveTools([
    {
      name: "double",
      description: "Doubles a number",
      input: Schema.Struct({ n: Schema.Finite }),
      run: async (input) => ({
        ok: true,
        text: String((input as { n: number }).n * 2),
      }),
    },
  ]);
  const ask = async (
    method: string,
    params = {},
    headers: Record<string, string> = tools.headers,
  ) => {
    const response = await fetch(tools.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const data = /^data: (.*)$/m.exec(await response.text())?.[1];
    return {
      status: response.status,
      ...(JSON.parse(data ?? "{}") as Reply),
    };
  };
  expect((await ask("tools/list", {}, {})).status).toBe(401);
  expect(
    (await ask("tools/list", {}, { authorization: "Bearer no" })).status,
  ).toBe(401);
  expect((await ask("tools/list")).result?.tools).toMatchObject([
    { name: "double", inputSchema: { type: "object", required: ["n"] } },
  ]);
  const call = (n: unknown) =>
    ask("tools/call", { name: "double", arguments: { n } });
  expect((await call(21)).result).toEqual({
    isError: false,
    content: [{ type: "text", text: "42" }],
  });
  expect((await call("x")).result?.isError).toBe(true);
  expect((await ask("tools/call", { name: "nope" })).error).toBeDefined();
  await tools.close();
});
