/** Each test replays a path that the models in docs/models found, against the real code. */
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { LogFile } from "../src/log";
import { Refusal } from "../src/refusal";
import { Storage } from "../src/storage";
import { Store } from "../src/store";
import { scratch } from "./kit";
import { AS_ROOT, lockFile } from "./locked";
import { scripted } from "./scripted-provider";
import { studio } from "./studio";

describe.concurrent("races", () => {
  test("a message sent as the agent finishes is always read (ChatRun, EveryMessageIsRead)", async () => {
    const heard = new Set<string>();
    const agent = scripted(
      async ({ text }) => {
        for (const [name] of text.matchAll(/\bm\d+\b/g)) heard.add(name);
        await Bun.sleep(Math.random() * 3);
      },
      { steer: true },
    );
    await using it = await studio([agent]);
    const upload = async () =>
      (await (
        await fetch(`${it.base}/api/upload`, {
          method: "POST",
          headers: { "x-file-name": "a.png", "content-type": "image/png" },
          body: new Uint8Array(600_000),
        })
      ).json()) as never;
    const { chat } = await it.call("chats.create", { text: "m0" });
    for (let i = 1; i <= 60; i++) {
      // Preparing a picture takes a moment, and the agent can finish in exactly that moment.
      await it.call("chats.send", {
        chat,
        text: `m${i}`,
        files: i % 2 ? [await upload()] : [],
      });
      if (i % 3 === 0) await Bun.sleep(Math.random() * 6);
    }
    await it.until(chat, (now) => now.run === null);
    await Bun.sleep(50);
    const missed = Array.from({ length: 61 }, (_, i) => `m${i}`).filter(
      (name) => !heard.has(name),
    );
    expect(missed).toEqual([]);
  });

  test("stop, then a new message at once: the new work is not cut off (ChatRun, AStopNeverCutsOffTheNextRun)", async () => {
    const finished: string[] = [];
    const agent = scripted(
      async ({ text }, stage) => {
        for (let i = 0; i < 12 && !stage.signal.aborted; i++)
          await Bun.sleep(25);
        if (!stage.signal.aborted) finished.push(text.split("\n")[0]!);
        stage.say(`did ${text}`);
      },
      { steer: true, slowStop: 80 },
    );
    await using it = await studio([agent]);
    const { chat } = await it.call("chats.create", { text: "first" });
    await Bun.sleep(80);
    await it.call("chats.do", { chat, what: "stop" });
    await it.call("chats.send", { chat, text: "second" });
    const done = await it.until(chat, (now) => now.run === null);
    expect(finished).toEqual(["second"]);
    expect(done.items.at(-1)).toMatchObject({ kind: "text" });
    expect(JSON.stringify(done.items)).not.toContain("did first");
  });

  test("a message you sent just before you stopped goes along with your next one", async () => {
    const heard: string[] = [];
    const agent = scripted(
      async ({ text }, stage) => {
        heard.push(text);
        for (
          let i = 0;
          i < 200 && !stage.signal.aborted && text.includes("long");
          i++
        )
          await Bun.sleep(10);
      },
      { steer: true },
    );
    await using it = await studio([agent]);
    const { chat } = await it.call("chats.create", { text: "long" });
    // The agent is still starting, so this message waits. Then you stop.
    await it.call("chats.send", { chat, text: "use blue" });
    await it.call("chats.do", { chat, what: "stop" });
    await it.call("chats.send", { chat, text: "go on" });
    await it.until(chat, (now) => now.run === null);
    expect(heard.join("\n")).toContain("use blue");
    expect(heard.join("\n")).toContain("go on");
  });

  test.skipIf(AS_ROOT)(
    "when the old folder cannot be emptied after a move, no video is lost (StorageMove, TheRealFolderIsComplete)",
    async () => {
      await using folder = scratch("move");
      const store = Store.open(folder.path);
      const log = new LogFile(join(folder.path, "logs")).logger();
      const from = join(folder.path, "chats");
      const chats: string[] = Array.from({ length: 3 }, () =>
        crypto.randomUUID(),
      );
      for (const chat of chats) {
        await mkdir(join(from, chat, "videos"), { recursive: true });
        await writeFile(join(from, chat, "videos/a.mp4"), chat);
      }
      const storage = new Storage(store, from, log);
      storage.prepare();
      // This file can be read but not deleted.
      const locked = join(from, chats[1]!, "videos/a.mp4");
      const unlock = await lockFile(locked);
      const target = join(folder.path, "new");
      await storage.change(target, true, () => {}).catch(() => {});
      for (const chat of chats)
        expect(existsSync(join(storage.folder, chat, "videos/a.mp4"))).toBe(
          true,
        );
      await unlock();
      // The next start finishes the job.
      const later = new Storage(store, from, log);
      await later.recover(() => {});
      expect(later.folder).toBe(target);
      for (const chat of chats) {
        expect(await Bun.file(join(target, chat, "videos/a.mp4")).text()).toBe(
          chat,
        );
        expect(existsSync(join(from, chat))).toBe(false);
      }
      // The copy took over the permissions of the locked folder.
      await chmod(join(target, chats[1]!, "videos"), 0o700);
      store.close();
    },
  );

  test("the same folder under another name is not a new folder", async () => {
    await using folder = scratch("move");
    const store = Store.open(folder.path);
    const from = join(folder.path, "chats");
    const chat = crypto.randomUUID();
    await mkdir(join(from, chat), { recursive: true });
    await writeFile(join(from, chat, "a.mp4"), "video");
    await symlink(from, join(folder.path, "link"));
    await symlink(folder.path, join(folder.path, "parent"));
    const storage = new Storage(
      store,
      from,
      new LogFile(join(folder.path, "logs")).logger(),
    );
    storage.prepare();
    for (const name of [
      "CHATS",
      "link",
      "parent/chats",
      "link/inner",
      "parent",
      "chats/inner",
    ]) {
      const tried = storage.change(join(folder.path, name), true, () => {});
      // On a disk that tells capitals apart, the first one really is another folder.
      if (name !== "CHATS" || existsSync(join(folder.path, "CHATS", chat)))
        expect([
          name,
          await tried.catch((error: Refusal) => error.code),
        ]).toEqual([name, "invalid"]);
      else {
        await tried;
        await storage.change(from, true, () => {});
      }
      expect(await Bun.file(join(storage.folder, chat, "a.mp4")).text()).toBe(
        "video",
      );
    }
    store.close();
  });

  test.skipIf(AS_ROOT)(
    "moving back to a folder that still has older videos of a chat keeps both",
    async () => {
      await using folder = scratch("move");
      const store = Store.open(folder.path);
      const log = new LogFile(join(folder.path, "logs")).logger();
      const from = join(folder.path, "chats");
      const target = join(folder.path, "new");
      const [chat, other] = [
        crypto.randomUUID(),
        crypto.randomUUID(),
      ].toSorted();
      const write = async (path: string, text: string) => {
        await mkdir(join(path, ".."), { recursive: true });
        await writeFile(path, text);
      };
      await write(join(from, chat!, "videos/a/v2/video.mp4"), "second");
      await write(join(from, chat!, "notes"), "the new and longer version");
      await write(join(from, other!, "videos/b/v1/video.mp4"), "other");
      await write(join(target, chat!, "videos/a/v1/video.mp4"), "first");
      await write(join(target, chat!, "notes"), "old");
      const read = (...path: string[]) => Bun.file(join(...path)).text();
      const storage = new Storage(store, from, log);
      storage.prepare();
      // First with a file that cannot be read, so the move fails after the first chat was joined.
      await Bun.$`chmod 000 ${join(from, other!, "videos/b/v1/video.mp4")}`;
      expect(
        await storage
          .change(target, true, () => {})
          .catch((error: Refusal) => error.code),
      ).toBe("failed");
      expect(storage.folder).toBe(from);
      expect(await read(from, chat!, "videos/a/v2/video.mp4")).toBe("second");
      expect(await read(target, chat!, "videos/a/v1/video.mp4")).toBe("first");
      expect(await read(target, chat!, "notes")).toBe("old");
      await Bun.$`chmod 600 ${join(from, other!, "videos/b/v1/video.mp4")}`;
      await storage.change(target, true, () => {});
      expect(await read(target, chat!, "videos/a/v1/video.mp4")).toBe("first");
      expect(await read(target, chat!, "videos/a/v2/video.mp4")).toBe("second");
      expect(await read(target, chat!, "notes")).toBe(
        "the new and longer version",
      );
      expect(await read(target, other!, "videos/b/v1/video.mp4")).toBe("other");
      expect(
        (await readdir(target)).filter((name) => !name.startsWith(".")).length,
      ).toBe(2);
      expect(existsSync(join(from, chat!))).toBe(false);
      store.close();
    },
  );

  test.skipIf(AS_ROOT)(
    "Finder's own files, and what a crash left, do not get in the way",
    async () => {
      await using folder = scratch("move");
      const store = Store.open(folder.path);
      const log = new LogFile(join(folder.path, "logs")).logger();
      const from = join(folder.path, "chats");
      const target = join(folder.path, "new");
      const chat = crypto.randomUUID();
      const write = async (path: string, text: string) => {
        await mkdir(join(path, ".."), { recursive: true });
        await writeFile(path, text);
      };
      const read = (...path: string[]) => Bun.file(join(...path)).text();
      await write(join(from, chat, "videos/.DS_Store"), "Finder");
      await write(join(from, chat, "videos/a/v2/video.mp4"), "second");
      // A crash came between the two names, and a failed undo left a copy in the place of the original.
      await write(
        join(target, `${chat}.before/videos/a/v1/video.mp4`),
        "first",
      );
      await write(join(target, chat, "videos/a/v2/video.mp4"), "half");
      const storage = new Storage(store, from, log);
      storage.prepare();
      expect((await storage.view()).videos.count).toBe(1);

      const locked = join(from, chat, "videos/a/v2/video.mp4");
      await Bun.$`chmod 000 ${locked}`;
      const problem = await storage
        .change(target, true, () => {})
        .catch(({ message }: Refusal) => message);
      expect(problem).toContain("a file may not be read or written");
      expect(problem).not.toContain("video.mp4");
      // Only the original is left, under its own name.
      expect(
        (await readdir(target)).filter((name) => name.includes(chat)),
      ).toEqual([chat]);
      expect(await read(target, chat, "videos/a/v1/video.mp4")).toBe("first");
      expect(existsSync(join(target, chat, "videos/a/v2"))).toBe(false);

      await Bun.$`chmod 600 ${locked}`;
      await storage.change(target, true, () => {});
      expect(await read(target, chat, "videos/a/v1/video.mp4")).toBe("first");
      expect(await read(target, chat, "videos/a/v2/video.mp4")).toBe("second");
      store.close();
    },
  );
});
