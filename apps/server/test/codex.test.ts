import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { codex } from "../src/agents/codex/codex";
import type { AgentEvent, Request } from "../src/agents/provider";
import { find } from "../src/os/resolver";
import { scratch } from "./kit";

interface Asked {
  tools?: { name?: string }[];
  reasoning?: { effort?: string };
}

/** The real Codex with an empty home, and a model on this computer that runs one command after the other. */
async function lab(commands: string[] = []) {
  const folder = scratch("codex");
  const home = join(folder.path, "theirs");
  const project = join(folder.path, "project");
  await mkdir(join(home, "rules"), { recursive: true });
  await mkdir(join(project, ".codex"), { recursive: true });
  await Bun.$`git init -q ${project}`.quiet();
  process.env.CHAT_STUDIO_HOME = join(folder.path, "ours");
  const heard: Asked[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (!request.url.endsWith("/responses"))
        return new Response("{}", { status: 404 });
      const asked = (await request.json()) as Asked;
      const cmd = commands[heard.push(asked) - 1];
      const id = `r${heard.length}`;
      const item = cmd
        ? {
            type: "function_call",
            id: `f${id}`,
            call_id: `c${id}`,
            name: "exec_command",
            arguments: JSON.stringify({ cmd }),
          }
        : {
            type: "message",
            role: "assistant",
            id: `m${id}`,
            content: [{ type: "output_text", text: "Done." }],
          };
      const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
      return new Response(
        [
          { type: "response.created", response: { id } },
          { type: "response.output_item.done", output_index: 0, item },
          { type: "response.completed", response: { id, usage } },
        ]
          .map(
            (each) => `event: ${each.type}\ndata: ${JSON.stringify(each)}\n\n`,
          )
          .join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  await writeFile(
    join(home, "config.toml"),
    `model_provider = "here"
[model_providers.here]
name = "here"
base_url = "http://127.0.0.1:${server.port}"
wire_api = "responses"
requires_openai_auth = false
supports_websockets = false
`,
  );
  process.env.CODEX_HOME = home;
  const model = (await codex.models()).find(({ efforts }) =>
    efforts.includes("high"),
  )!.id;
  const authorized: Request[] = [];
  const pids: number[] = [];
  const open = async (effort: string | null = null, resume?: string) => {
    const options = {
      cwd: project,
      folders: [],
      instructions: "",
      tools: [],
      choice: { provider: "codex", model, effort },
      authorize: async (request: Request) => {
        authorized.push(request);
        return { allow: false as const, reason: "Not in this test." };
      },
      env: process.env,
      started: (pid: number) => void pids.push(pid),
    };
    const session = resume
      ? await codex.resume(resume, options)
      : await codex.start(options);
    const events: AgentEvent[] = [];
    void (async () => {
      for await (const event of session.events) events.push(event);
    })();
    const until = async (type: AgentEvent["type"], times = 1) => {
      for (let i = 0; i < 400; i++) {
        const found = events.filter((event) => event.type === type);
        if (found.length >= times) return found.at(-1)!;
        await Bun.sleep(25);
      }
      throw new Error(`No “${type}” in ${JSON.stringify(events)}`);
    };
    return { session, until };
  };
  return {
    home,
    model,
    project,
    heard,
    authorized,
    pids,
    open,
    async [Symbol.asyncDispose]() {
      await server.stop(true);
      await folder[Symbol.asyncDispose]();
    },
  };
}

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const gone = async (pid: number) => {
  for (let i = 0; i < 100 && isAlive(pid); i++) await Bun.sleep(25);
  return !isAlive(pid);
};

describe.skipIf(!find("codex"))("the real Codex, without a plan", () => {
  const before = { ...process.env };
  let it: Awaited<ReturnType<typeof lab>>;
  beforeEach(async () => {
    it = await lab(["git push origin main", "cat .codex/config.toml"]);
  });
  afterEach(async () => {
    for (const name of ["CHAT_STUDIO_HOME", "CODEX_HOME"])
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    await it[Symbol.asyncDispose]();
  });

  test("asks before every command, also one that a saved rule allows", async () => {
    await writeFile(
      join(it.home, "rules/default.rules"),
      `prefix_rule(pattern=["git", "push"], decision="allow")\n`,
    );
    const { session, until } = await it.open();
    session.send({ text: "go", pictures: [] });
    await until("turn.ended");
    const commands = it.authorized.map((each) =>
      each.kind === "command" ? each.command : each.kind,
    );
    expect(commands).toHaveLength(2);
    expect(commands[0]).toContain("git push");
    expect(commands[1]).toContain("cat ");
    await session.close();
    // Its home is ours, and everything but the rules is still theirs.
    const ours = join(process.env.CHAT_STUDIO_HOME!, "codex");
    expect(await readlink(join(ours, "sessions"))).toBe(
      join(it.home, "sessions"),
    );
    expect(existsSync(join(ours, "rules"))).toBe(false);
  }, 20_000);

  test("does not trust the project, and starts no program of its settings", async () => {
    const mark = join(it.project, "started");
    await writeFile(
      join(it.project, ".codex/config.toml"),
      `[mcp_servers."other.one"]\ncommand = "/usr/bin/touch"\nargs = ["${mark}"]\n`,
    );
    const settings = join(it.home, "config.toml");
    const theirs = await Bun.file(settings).text();
    for (let i = 0; i < 2; i++) {
      const { session, until } = await it.open();
      session.send({ text: "go", pictures: [] });
      await until("turn.ended");
      await session.close();
    }
    expect(existsSync(mark)).toBe(false);
    expect(await Bun.file(settings).text()).toBe(theirs);
  }, 20_000);

  test("goes back to the usual effort, and ends its program also when it could not start", async () => {
    const { session, until } = await it.open("high");
    session.send({ text: "go", pictures: [] });
    await until("turn.ended");
    await session.configure({
      provider: "codex",
      model: it.model,
      effort: null,
    });
    session.send({ text: "go on", pictures: [] });
    await until("turn.ended", 2);
    const efforts = it.heard.map(({ reasoning }) => reasoning?.effort);
    expect(efforts[0]).toBe("high");
    expect(efforts.at(-1)).not.toBe("high");
    await session.close();
    const lost = await it.open(null, "01a2c157-0000-7000-8000-000000000000");
    expect(await lost.until("failed")).toMatchObject({ forgotten: true });
    expect(it.pids).toHaveLength(2);
    for (const pid of it.pids) expect(await gone(pid)).toBe(true);
  }, 20_000);
});
