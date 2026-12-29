import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { Schema } from "effect";

import { identify } from "../../server/src/instance/instance";
import { ROOT, scratch } from "../../server/test/kit";
import { scripted } from "../../server/test/scripted-provider";
import { type Studio, studio } from "../../server/test/studio";
import { COMMANDS } from "../src/commands";
import { helpFor, markdown, shapeOf } from "../src/help";
import { styleFor, table, width } from "../src/output";
import { parse } from "../src/parse";
import { EXIT } from "../src/spec";

// It starts many programs, and other tests may run at the same time.
setDefaultTimeout(30_000);
const home = scratch("cli");
let it: Studio;
let name: string;
let chat: string;
const run = async (
  args: string[],
  env: Record<string, string> = {},
  cwd = ROOT,
) => {
  const child = Bun.spawn(
    [process.execPath, join(ROOT, "apps/cli/src/main.ts"), ...args],
    {
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        NO_COLOR: "",
        FORCE_COLOR: "",
        CHAT_STUDIO_HOME: home.path,
        ...env,
      },
    },
  );
  const [out, problem, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, problem, code };
};
/** Runs a command as a program would, and checks its answer against the shape it promises. */
const ask = async <T = Record<string, unknown>>(
  command: string,
  ...rest: string[]
): Promise<T> => {
  const { out, code, problem } = await run([
    ...command.split(" "),
    ...rest,
    "--json",
    "--instance",
    name,
  ]);
  if (code !== 0)
    throw new Error(`${command} ended with ${code}: ${out}${problem}`);
  expect(problem).toBe("");
  const value: unknown = JSON.parse(out);
  Schema.decodeUnknownSync(
    COMMANDS.find((each) => each.name === command)!
      .output as Schema.ConstraintDecoder<unknown>,
  )(value);
  return value as T;
};

beforeAll(async () => {
  const agent = scripted(async ({ text }, stage) => {
    if (text.includes("break")) {
      await stage.use("open_window", { url: "http://127.0.0.1:9/" });
      throw new Error("The agent gave up");
    }
    if (text.includes("ask"))
      stage.say(
        (await stage.use("ask", { question: "Which?", options: [] })).text,
      );
    if (text.includes("long"))
      for (let i = 0; i < 400 && !stage.signal.aborted; i++)
        await stage.ownTool("busy", async () => {
          await Bun.sleep(20);
          return true;
        });
    stage.say(`did ${text}`);
  });
  it = await studio([agent], { home: home.path });
  name = (await it.call("app.status")).name;
  ({ chat } = await it.call("chats.create", { text: "Show the first thing" }));
  await it.until(chat, (now) => now.run === null);
});
afterAll(async () => {
  await it[Symbol.asyncDispose]();
  await home[Symbol.asyncDispose]();
});

describe("as a program", () => {
  test("every reading command answers in the shape it promises", async () => {
    await Promise.all(
      [
        "status",
        "instances",
        "chats list",
        "videos",
        "settings",
        "logs",
        "agents",
        "storage",
        "login",
      ].map((command) => ask(command)),
    );
    const shown = await ask<{ timeline: unknown[]; ended: string }>(
      "chats show",
      chat.slice(0, 8),
    );
    expect(shown.ended).toBe("done");
    expect(shown.timeline.length).toBe(2);
  });

  test("starts, sends, holds, stops and deletes", async () => {
    const made = await ask<{ id: string; turn: string }>(
      "chats new",
      "Tell",
      "me",
      "more",
      "--wait",
    );
    expect(made.turn).toBe("yours");
    expect(
      await ask<{ turn: string }>("chats send", made.id, "a long one"),
    ).toMatchObject({ turn: "working" });
    expect(await ask<{ turn: string }>("chats pause", made.id)).toMatchObject({
      turn: "paused",
    });
    expect(await ask<{ turn: string }>("chats resume", made.id)).toMatchObject({
      turn: "working",
    });
    expect(await ask<{ turn: string }>("chats stop", made.id)).toMatchObject({
      turn: "yours",
    });
    const refused = await run([
      "chats",
      "delete",
      made.id,
      "--json",
      "--instance",
      name,
    ]);
    expect(refused.code).toBe(EXIT.unconfirmed);
    expect(
      await ask<{ chat: string }>("chats delete", made.id, "--yes"),
    ).toMatchObject({ chat: made.id });
  });

  test("changes one part of the look and keeps the rest", async () => {
    await ask("settings set", "captions", "false");
    expect(await ask("settings", "captions")).toEqual({ captions: false });
    const { look } = await ask<{
      look: { backdrop: string; cursor: { color: string; size: number } };
    }>("settings set", "look", '{"cursor":{"color":"#0fa47a"}}');
    expect(look).toMatchObject({
      backdrop: "studio",
      cursor: { color: "#0fa47a", size: 30 },
    });
  });

  test("a failed session says what failed", async () => {
    const { chat: broken } = await it.call("chats.create", {
      text: "break it",
    });
    await it.until(broken, (now) => now.run === null);
    const shown = await ask<{
      ended: string;
      problems: { what: string; detail: string }[];
    }>("chats show", broken);
    expect(shown.ended).toContain("gave up");
    expect(shown.problems[0]).toMatchObject({ detail: "http://127.0.0.1:9/" });
    expect(shown.problems[0]!.what).toContain("did not open");
  });

  test("wrong input gives one JSON error, a clear exit code, and never waits", async () => {
    for (const [args, code] of [
      [["chats", "show", "nope"], EXIT.missing],
      [["chats", "lst"], EXIT.usage],
      [["settings", "set", "fontSize", "big"], EXIT.usage],
      [["settings", "set", "nothing", "1"], EXIT.usage],
      [["logs", "--level", "loud"], EXIT.usage],
      [["chats", "list", "--limit", "x"], EXIT.usage],
      [["login", "maybe"], EXIT.usage],
      [["login", "on"], EXIT.failed],
      [["status", "--instance", "gone"], EXIT.missing],
    ] as const) {
      const {
        out,
        problem,
        code: got,
      } = await run([
        ...args,
        "--json",
        ...(args.includes("--instance" as never) ? [] : ["--instance", name]),
      ]);
      expect({ args, got, problem }).toEqual({ args, got: code, problem: "" });
      expect(JSON.parse(out)).toMatchObject({
        error: { code, message: expect.any(String) as string },
      });
    }
  });
});

describe("for a person", () => {
  test("color only at a terminal, and never with NO_COLOR", async () => {
    const plain = await run(["chats", "list", "--instance", name]);
    expect(plain.out).not.toContain("\u001b[");
    expect(plain.out).toContain("Show the first thing");
    expect(
      (await run(["chats", "list", "--instance", name], { FORCE_COLOR: "1" }))
        .out,
    ).toContain("\u001b[");
    expect(
      (
        await run(["chats", "list", "--instance", name], {
          FORCE_COLOR: "1",
          NO_COLOR: "1",
        })
      ).out,
    ).not.toContain("\u001b[");
  });

  test("a delete at a terminal asks first, and no means no", async () => {
    const talk = async (answer: string) => {
      const { chat: id } = await it.call("chats.create", { text: "quick" });
      await it.until(id, (now) => now.run === null);
      let seen = "";
      const child = Bun.spawn(
        [
          process.execPath,
          join(ROOT, "apps/cli/src/main.ts"),
          "chats",
          "delete",
          id,
          "--instance",
          name,
        ],
        {
          cwd: ROOT,
          env: { ...process.env, CHAT_STUDIO_HOME: home.path },
          terminal: {
            cols: 100,
            rows: 30,
            data: (terminal, data) => {
              const before = seen;
              seen += new TextDecoder().decode(data);
              if (!before.includes("[y/N]") && seen.includes("[y/N]"))
                terminal.write(`${answer}\r`);
            },
          },
        },
      );
      return {
        code: await child.exited,
        seen,
        left: (await it.call("chats.list")).some((each) => each.id === id),
      };
    };
    const no = await talk("n");
    expect(no).toMatchObject({ code: EXIT.unconfirmed, left: true });
    expect(no.seen).toContain("0 videos");
    expect(await talk("y")).toMatchObject({ code: 0, left: false });
  });

  test("tables fit the terminal", () => {
    const text = table(
      [
        { title: "Name", flexible: true },
        { title: "When", right: true },
      ],
      [
        ["A very long title that does not fit in here at all", "now"],
        ["Übergrößen 🎬", "12m"],
      ],
      styleFor(false),
      40,
    );
    for (const line of text.split("\n"))
      expect(width(line)).toBeLessThanOrEqual(40);
  });

  test("logs --follow shows a line that comes after a quiet moment", async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        join(ROOT, "apps/cli/src/main.ts"),
        ...["logs", "--follow", "--json", "--instance", name],
      ],
      {
        stdin: "ignore",
        stdout: "pipe",
        env: { ...process.env, CHAT_STUDIO_HOME: home.path },
      },
    );
    let out = "";
    const reading = (async () => {
      for await (const part of child.stdout.pipeThrough(
        new TextDecoderStream(),
      ))
        out += part;
    })();
    for (let i = 0; i < 100 && !out; i++) await Bun.sleep(50);
    await Bun.sleep(1200);
    const before = out.length;
    const { chat: made } = await it.call("chats.create", { text: "break it" });
    for (let i = 0; i < 100 && !out.slice(before).includes(made); i++)
      await Bun.sleep(50);
    child.kill();
    await reading;
    expect(out.slice(before)).toContain(made);
    await it.call("chats.delete", { chat: made });
  });

  test("help is also a word", async () => {
    expect((await run(["help", "open"])).out).toBe(
      (await run(["open", "--help"])).out,
    );
    expect((await run(["help"])).out).toBe((await run(["--help"])).out);
  });

  test("help covers every command, and examples are real", () => {
    for (const command of COMMANDS) {
      expect(helpFor(command, styleFor(false))).toContain(
        `chat-studio ${command.name}`,
      );
      expect(shapeOf(command.output)).toMatch(/[{[]/);
      for (const example of command.examples) {
        const words = [
          ...example.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g),
        ].map((match) => match[1] ?? match[2] ?? match[3]!);
        expect(parse(words.slice(1), COMMANDS).command?.name).toBe(
          command.name,
        );
      }
    }
    expect(markdown(COMMANDS)).toContain("## chats delete");
  });
});

test("reads still work after the app closes, and changes say what to do", async () => {
  await it.stop();
  expect((await ask<unknown[]>("chats list")).length).toBeGreaterThan(0);
  await Promise.all([
    ask("chats show", "latest"),
    ask("videos"),
    ask("settings"),
    ask("logs"),
    ask("storage"),
    ask("status"),
  ]);
  const { code, out } = await run([
    "chats",
    "send",
    "latest",
    "hi",
    "--json",
    "--instance",
    name,
  ]);
  expect(code).toBe(EXIT.closed);
  expect(JSON.parse(out)).toMatchObject({
    error: { hint: expect.stringContaining("chat-studio open") as string },
  });
});

/** What this checkout calls its app: “main”, or the name of the worktree. */
const usual = identify({ checkout: ROOT }).name;

test("open, status, stop and clean, from start to end", async () => {
  const own = join(home.path, "own");
  await mkdir(own);
  const env = { CHAT_STUDIO_HOME: own, CHAT_STUDIO_PORTLESS: "off" };
  const [one, two] = await Promise.all([
    run(["open", "--no-browser", "--json"], env),
    run(["open", "--no-browser", "--json"], env),
  ]);
  // Two at the same time must end up with one server.
  expect((JSON.parse(one.out) as { pid: number }).pid).toBe(
    (JSON.parse(two.out) as { pid: number }).pid,
  );
  expect(JSON.parse((await run(["status", "--json"], env)).out)).toMatchObject({
    running: true,
  });
  expect(JSON.parse((await run(["stop", "--json"], env)).out)).toEqual({
    stopped: [usual],
  });
  // Without the usual one, a command means the one that “bun run dev” started here.
  // A linked worktree has one name for both, so this is only about the main checkout.
  if (usual === "main") {
    await run(["open", "--no-browser", "--json", "--instance", "dev"], env);
    expect(
      JSON.parse((await run(["status", "--json"], env)).out),
    ).toMatchObject({ instance: { name: "dev" }, running: true });
    expect(JSON.parse((await run(["stop", "--json"], env)).out)).toEqual({
      stopped: ["dev"],
    });
  }
  // “Stopped” means that the process is gone, not that it was asked to go.
  expect(() =>
    process.kill((JSON.parse(one.out) as { pid: number }).pid, 0),
  ).toThrow();
  expect(JSON.parse((await run(["status", "--json"], env)).out)).toMatchObject({
    running: false,
  });
  expect(JSON.parse((await run(["clean", "--json"], env)).out)).toEqual({
    ended: [],
    forgotten: [],
  });
}, 20_000);
