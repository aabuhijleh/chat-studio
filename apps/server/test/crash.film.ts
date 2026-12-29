import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  blankChat,
  type ChatState,
  createClient,
  evolve,
  illegal,
} from "@chat-studio/contracts";

import { processTable } from "../src/instance/processes";
import { probe, ROOT, scratch, testApp } from "./kit";
import { AS_ROOT, lockFile } from "./locked";

/** Starts the server as its own process and gives a way to kill it without warning. */
async function launch(data: string, home: string, url: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      join(ROOT, "apps/server/test/fixtures/server.ts"),
      data,
      url,
    ],
    {
      env: { ...process.env, CHAT_STUDIO_HOME: home },
      stdout: "pipe",
      stderr: "ignore",
    },
  );
  let port = 0;
  for await (const part of child.stdout) {
    port = (JSON.parse(new TextDecoder().decode(part)) as { port: number })
      .port;
    break;
  }
  const call = createClient(`http://127.0.0.1:${port}`);
  // Small videos, because these tests are about what is left and not about the picture.
  await call("settings.set", {
    change: { videoSize: "1280×720", fps: "30" },
  });
  const state = async (chat: string): Promise<ChatState> =>
    (await call("chats.log", { chat })).reduce(evolve, blankChat(chat));
  const until = async (
    chat: string,
    test: (state: ChatState) => boolean,
    seconds = 30,
  ) => {
    const deadline = Date.now() + seconds * 1000;
    for (;;) {
      const now = await state(chat);
      if (test(now)) return now;
      if (Date.now() > deadline)
        throw new Error(`Gave up. Last: ${JSON.stringify(now.items.at(-1))}`);
      await Bun.sleep(25);
    }
  };
  const role = async (name: string) =>
    (await call("app.status")).processes.find((each) => each.role === name);
  const waitFor = async (name: string) => {
    for (let i = 0; i < 1200; i++) {
      const found = await role(name);
      if (found) return found.pid;
      await Bun.sleep(10);
    }
    throw new Error(`No ${name} appeared.`);
  };
  return {
    child,
    call,
    state,
    until,
    waitFor,
    kill: async () => {
      child.kill("SIGKILL");
      await child.exited;
    },
    stop: async () => {
      child.kill("SIGTERM");
      await child.exited;
    },
    /** Also after a failed test, so nothing is left behind. */
    [Symbol.asyncDispose]: async () => {
      child.kill("SIGTERM");
      if ((await Promise.race([child.exited, Bun.sleep(8000)])) === undefined)
        child.kill("SIGKILL");
    },
  };
}
/** Everything that mentions the data folder, or belongs to a process tree we were told about. */
const alive = async (pids: number[]) =>
  (await processTable())
    .filter((row) => pids.includes(row.pid))
    .map((row) => row.command.slice(0, 80));
/** Where this server's browsers keep their profiles. */
const temporaryFolders = async (data: string) =>
  Promise.all(
    (await readdir(join(data, "processes")))
      .filter((name) => name.endsWith(".owner"))
      .map((name) => Bun.file(join(data, "processes", name)).text()),
  );
const working = (label: string) => (now: ChatState) =>
  JSON.stringify(now.items.at(-1)).includes(label);

describe.concurrent("when something dies", () => {
  test("Chrome dies while rehearsing: the agent is told, and opens it again", async () => {
    await using folder = scratch("crash");
    await using app = await testApp();
    await using server = await launch(
      join(folder.path, "data"),
      folder.path,
      app.url,
    );
    const { chat } = await server.call("chats.create", { text: "rehearse" });
    await server.until(chat, working("Looking"));
    process.kill(await server.waitFor("browser"), "SIGKILL");
    const told = await server.until(chat, (now) =>
      JSON.stringify(now.items).includes("closed by itself"),
    );
    expect(illegal(told)).toBeNull();
    await server.until(
      chat,
      (now) => JSON.stringify(now.items).split('"Opening ').length > 2,
    );
    await server.stop();
  }, 40_000);

  test("Chrome dies while recording: no half take is kept, and the next try works", async () => {
    await using folder = scratch("crash");
    await using app = await testApp();
    await using server = await launch(
      join(folder.path, "data"),
      folder.path,
      app.url,
    );
    const { chat } = await server.call("chats.create", { text: "record" });
    const footage = join(folder.path, "data/chats", chat, "footage");
    await server.until(chat, () => existsSync(footage));
    await Bun.sleep(1200);
    process.kill(await server.waitFor("browser"), "SIGKILL");
    const done = await server.until(chat, (now) => now.videos.length === 1, 35);
    expect(done.videos[0]!.version).toBe(1);
    expect(await readdir(footage)).toHaveLength(1);
    await server.stop();
  }, 60_000);

  test("the encoder dies while drawing: the agent hears it and tries again", async () => {
    await using folder = scratch("crash");
    await using app = await testApp();
    await using server = await launch(
      join(folder.path, "data"),
      folder.path,
      app.url,
    );
    const { chat } = await server.call("chats.create", { text: "record" });
    process.kill(await server.waitFor("encoder"), "SIGKILL");
    const done = await server.until(chat, (now) => now.videos.length === 1, 45);
    expect(JSON.stringify(done.items)).toContain("could not be written");
    const { video } = await probe(
      join(folder.path, "data/chats", chat, "videos/ledger/v1/video.mp4"),
    );
    expect(Number(video.nb_read_frames)).toBeGreaterThan(30);
    await server.stop();
  }, 70_000);

  for (const [moment, role] of [
    ["recording", "browser"],
    ["drawing", "encoder"],
  ] as const)
    test(`the server dies while ${moment}: the next start keeps everything and leaves nothing running`, async () => {
      await using folder = scratch("crash");
      await using app = await testApp();
      const data = join(folder.path, "data");
      let server = await launch(data, folder.path, app.url);
      const { chat } = await server.call("chats.create", { text: "record" });
      await server.waitFor(role);
      if (moment === "recording")
        await server.until(chat, () =>
          existsSync(join(data, "chats", chat, "footage")),
        );
      const before = await server.state(chat);
      const pids = (await server.call("app.status")).processes.map(
        ({ pid }) => pid,
      );
      const temporary = await temporaryFolders(data);
      expect(temporary.length).toBe(1);
      await server.kill();
      server = await launch(data, folder.path, app.url);
      expect(await alive(pids)).toEqual([]);
      expect(temporary.filter(existsSync)).toEqual([]);
      const after = await server.state(chat);
      expect(after.seq).toBeGreaterThanOrEqual(before.seq);
      expect(after.run).toBeNull();
      expect(after.items.at(-1)).toMatchObject({
        kind: "notice",
        resumable: true,
      });
      expect(illegal(after)).toBeNull();
      // Nothing half made is left in the chat's folder.
      const files = await readdir(join(data, "chats", chat), {
        recursive: true,
      });
      expect(files.filter((name) => /\.new-|\.part\.mp4/.test(name))).toEqual(
        [],
      );
      await server.call("chats.send", { chat, text: "record" });
      await server.until(chat, (now) => now.videos.length === 1, 40);
      await server.stop();
    }, 80_000);

  test("an app the agent started stops with the server, even after a crash, and one that ran before is left alone", async () => {
    await using folder = scratch("crash");
    await using mine = await testApp();
    const data = join(folder.path, "data");
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    // It starts in the background and its shell leaves, as many "up" scripts do.
    const command = `nohup ${process.execPath} ${join(ROOT, "apps/test-app/src/server.ts")} --port ${port} >/dev/null 2>&1 &`;
    const answers = (url: string) =>
      fetch(url).then(
        () => true,
        () => false,
      );
    let server = await launch(data, folder.path, mine.url);
    const { chat } = await server.call("chats.create", {
      text: `app ${command} @ http://127.0.0.1:${port}/`,
    });
    await server.until(chat, (now) =>
      JSON.stringify(now.items).includes("is running at"),
    );
    await server.kill();
    expect(await answers(`http://127.0.0.1:${port}/`)).toBe(true);
    server = await launch(data, folder.path, mine.url);
    expect(await answers(`http://127.0.0.1:${port}/`)).toBe(false);
    const again = await server.call("chats.create", {
      text: `app true @ ${mine.url}`,
    });
    await server.until(again.chat, (now) =>
      JSON.stringify(now.items).includes("already runs"),
    );
    await server.stop();
    expect(await answers(mine.url)).toBe(true);
  }, 40_000);

  test("a delete that a crash cut short is finished by the next start", async () => {
    await using folder = scratch("crash");
    const data = join(folder.path, "data");
    let server = await launch(data, folder.path, "http://127.0.0.1:1/");
    const { chat } = await server.call("chats.create", {
      text: "app true @ http://127.0.0.1:1/",
    });
    const home = join(data, "chats", chat);
    await mkdir(join(home, "footage/big"), { recursive: true });
    await Promise.all(
      Array.from({ length: 3000 }, (_, i) =>
        writeFile(join(home, "footage/big", `${i}`), "x".repeat(2000)),
      ),
    );
    void server.call("chats.delete", { chat }).catch(() => {});
    for (
      let i = 0;
      i < 2000 && (await server.call("chats.list")).length > 0;
      i++
    )
      await Bun.sleep(1);
    await server.kill();
    server = await launch(data, folder.path, "http://127.0.0.1:1/");
    expect(existsSync(home)).toBe(false);
    expect(await server.call("chats.list")).toEqual([]);
    await server.stop();
  }, 40_000);

  test.skipIf(AS_ROOT)(
    "a deleted chat whose files cannot be removed does not keep the server from starting",
    async () => {
      await using folder = scratch("crash");
      const data = join(folder.path, "data");
      let server = await launch(data, folder.path, "http://127.0.0.1:1/");
      const { chat } = await server.call("chats.create", {
        text: "app true @ http://127.0.0.1:1/",
      });
      const locked = join(data, "chats", chat, "locked");
      await mkdir(join(data, "chats", chat), { recursive: true });
      await writeFile(locked, "x");
      const unlock = await lockFile(locked);
      await server.call("chats.delete", { chat }).catch(() => {});
      await server.stop();
      server = await launch(data, folder.path, "http://127.0.0.1:1/");
      expect(await server.call("chats.list")).toEqual([]);
      await server.stop();
      await unlock();
      server = await launch(data, folder.path, "http://127.0.0.1:1/");
      expect(existsSync(join(data, "chats", chat))).toBe(false);
      await server.stop();
    },
    40_000,
  );

  test("a move that a crash cut short ends with one complete set of files", async () => {
    await using folder = scratch("crash");
    const data = join(folder.path, "data");
    const target = join(folder.path, "elsewhere");
    let server = await launch(data, folder.path, "http://127.0.0.1:1/");
    const chats: string[] = Array.from({ length: 6 }, () =>
      crypto.randomUUID(),
    );
    for (const chat of chats) {
      await mkdir(join(data, "chats", chat), { recursive: true });
      await Promise.all(
        Array.from({ length: 60 }, (_, i) =>
          writeFile(
            join(data, "chats", chat, `${i}`),
            `${chat} ${i}`.repeat(50),
          ),
        ),
      );
    }
    void server
      .call("storage.move", { to: target, bring: true })
      .catch(() => {});
    for (let i = 0; i < 2000 && !existsSync(join(target, chats[0]!)); i++)
      await Bun.sleep(1);
    await server.kill();
    server = await launch(data, folder.path, "http://127.0.0.1:1/");
    let where = await server.call("storage.get");
    for (let i = 0; i < 1000 && where.move?.state === "moving"; i++) {
      await Bun.sleep(25);
      where = await server.call("storage.get");
    }
    for (const chat of chats)
      expect((await readdir(join(where.folder, chat))).length).toBe(60);
    const other = where.folder === target ? join(data, "chats") : target;
    expect(
      existsSync(other)
        ? (await readdir(other)).filter((name) => chats.includes(name))
        : [],
    ).toEqual([]);
    await server.stop();
  }, 40_000);
});
