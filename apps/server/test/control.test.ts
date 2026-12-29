import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { illegal, type LiveWindow, seeded } from "@chat-studio/contracts";

import { testApp } from "./kit";
import { Forgotten, scripted } from "./scripted-provider";
import { studio } from "./studio";

/** Works in small steps that can be held, and counts what it did. */
const worker = (steps = 40, each = 25) => {
  const did: number[] = [];
  const agent = scripted(async ({ text }, stage) => {
    if (text.startsWith("quick")) return stage.say(`heard ${text}`);
    if (text.startsWith("ask")) {
      const { text: answer } = await stage.use("ask", {
        question: "Which one?",
        options: [
          { label: "A", detail: "" },
          { label: "B", detail: "" },
        ],
      });
      return stage.say(answer);
    }
    for (let i = 0; i < steps && !stage.signal.aborted; i++)
      await stage.ownTool(`step ${i}`, async () => {
        did.push(i);
        await Bun.sleep(each);
        return true;
      });
    stage.say("finished");
  });
  return { agent, did };
};

// Several real servers and browsers at once can be slow on a busy computer. That is not a failure.
setDefaultTimeout(20_000);

describe.concurrent("holding the agent", () => {
  test("pause stops it before the next thing it does, and resume lets it go on", async () => {
    const { agent, did } = worker();
    await using it = await studio([agent]);
    const { chat } = await it.call("chats.create", { text: "work" });
    await it.until(chat, () => did.length > 2);
    await it.call("chats.do", { chat, what: "pause" });
    await Bun.sleep(60);
    const at = did.length;
    await Bun.sleep(200);
    expect(did.length).toBe(at);
    await expect(it.call("chats.do", { chat, what: "pause" })).rejects.toThrow(
      "already waiting",
    );
    await it.call("chats.do", { chat, what: "resume" });
    await it.until(chat, () => did.length > at);
  });

  test("stop ends it at once, and nothing late reaches the chat", async () => {
    const { agent, did } = worker();
    await using it = await studio([agent]);
    const { chat } = await it.call("chats.create", { text: "work" });
    await it.until(chat, () => did.length > 2);
    await it.call("chats.do", { chat, what: "stop" });
    const { seq, run } = await it.state(chat);
    expect(run).toBeNull();
    await Bun.sleep(150);
    expect((await it.state(chat)).seq).toBe(seq);
    expect(agent.sessions()).toBe(0);
    // It can go on, with what it knew.
    await it.call("chats.send", { chat, text: "quick question" });
    expect(
      (await it.until(chat, (now) => now.run === null)).items.at(-1),
    ).toMatchObject({
      kind: "text",
      text: "heard quick question",
    });
  });

  test("a queued message goes out when the agent is done, and can be taken back before", async () => {
    const { agent } = worker(8);
    await using it = await studio([agent]);
    const { chat } = await it.call("chats.create", { text: "work" });
    await it.call("chats.send", { chat, text: "quick one", how: "queue" });
    await it.call("chats.send", { chat, text: "quick two", how: "queue" });
    const { queue } = await it.state(chat);
    await it.call("chats.unqueue", { chat, message: queue[0]!.id });
    const done = await it.until(
      chat,
      (now) => now.run === null && now.queue.length === 0,
    );
    expect(
      done.items.flatMap((item) => (item.kind === "text" ? [item.text] : [])),
    ).toEqual(["finished", "heard quick two"]);
  });

  test("a question waits for you, and your own words answer it too", async () => {
    const { agent } = worker();
    await using it = await studio([agent]);
    const { chat } = await it.call("chats.create", { text: "ask me" });
    const asked = await it.until(chat, "question");
    await it.call("chats.answer", {
      chat,
      question: asked.question!,
      answer: "B",
    });
    expect(
      (await it.until(chat, (now) => now.run === null)).items.at(-1),
    ).toMatchObject({
      text: "They answered: B",
    });
    await it.call("chats.send", { chat, text: "ask again" });
    await it.until(chat, "question");
    await it.call("chats.send", { chat, text: "Neither, use C" });
    expect(
      (await it.until(chat, (now) => now.run === null)).items.at(-1),
    ).toMatchObject({
      text: "They answered: Neither, use C",
    });
  });

  test("only as many agents work as you allow, and the others wait their turn", async () => {
    const { agent } = worker(6);
    await using it = await studio([agent], { settings: { atOnce: "1" } });
    const chats = await Promise.all(
      [1, 2, 3].map(() => it.call("chats.create", { text: "work" })),
    );
    await Bun.sleep(80);
    expect(agent.sessions()).toBe(1);
    // Stopping one that waits must not let two others in.
    await it.call("chats.do", { chat: chats[2]!.chat, what: "stop" });
    await Promise.all(
      chats.map(({ chat }) => it.until(chat, (now) => now.run === null)),
    );
    expect((await it.state(chats[1]!.chat)).items.at(-1)).toMatchObject({
      text: "finished",
    });
  });

  test("a chat that waits for your answer does not keep others from working", async () => {
    const { agent } = worker(3);
    await using it = await studio([agent], { settings: { atOnce: "1" } });
    const first = await it.call("chats.create", { text: "ask me" });
    const asked = await it.until(first.chat, "question");
    const second = await it.call("chats.create", { text: "work" });
    await it.until(second.chat, (now) => now.run === null, 5);
    await it.call("chats.answer", {
      chat: first.chat,
      question: asked.question!,
      answer: "B",
    });
    await it.until(first.chat, (now) => now.run === null, 5);
  });

  test("deleting a working chat stops it and removes only its own folder", async () => {
    const { agent } = worker();
    await using it = await studio([agent]);
    const [{ chat }, other] = await Promise.all([
      it.call("chats.create", { text: "work" }),
      it.call("chats.create", { text: "quick" }),
    ]);
    await it.until(chat, (now) => now.items.length > 1);
    await it.until(other.chat, (now) => now.run === null);
    const [mine, theirs] = [chat, other.chat].map((id) =>
      join(it.data, "chats", id),
    );
    expect(existsSync(mine!)).toBe(true);
    // Twice at the same time, as two open pages could.
    await Promise.all([
      it.call("chats.delete", { chat }),
      it.call("chats.delete", { chat }).catch(() => {}),
    ]);
    expect(existsSync(mine!)).toBe(false);
    expect(existsSync(theirs!)).toBe(true);
    await expect(it.call("chats.log", { chat })).rejects.toThrow(
      "does not exist",
    );
    expect(await it.call("chats.list")).toHaveLength(1);
  });

  test("random commands at random moments never leave a chat in a state that makes no sense", async () => {
    const { agent } = worker(12, 4);
    await using it = await studio([agent], { settings: { atOnce: "2" } });
    const seed = Number(process.env.SEED ?? 1);
    const random = seeded(seed);
    const chats = (
      await Promise.all(
        [1, 2, 3].map(() => it.call("chats.create", { text: "work" })),
      )
    ).map(({ chat }) => chat);
    for (let i = 0; i < 250; i++) {
      const chat = random.pick(chats);
      const state = await it.state(chat);
      const action = random.pick([
        () =>
          it.call("chats.send", {
            chat,
            text: random.pick(["work", "quick", "ask"]),
            how: random.pick(["steer", "queue"]),
          }),
        () =>
          it.call("chats.do", {
            chat,
            what: random.pick([
              "pause",
              "resume",
              "stop",
              "takeControl",
              "handBack",
              "sendQueued",
            ]),
          }),
        () =>
          it.call("chats.answer", {
            chat,
            question: state.question ?? "none",
            answer: "A",
          }),
        () =>
          it.call("chats.unqueue", {
            chat,
            message: state.queue[0]?.id ?? "none",
          }),
      ]);
      const doing = action().catch((error: Error) => {
        if (error.message.includes("Something went wrong"))
          throw new Error(`seed ${seed}: ${error.message}`);
      });
      if (random.chance(0.6)) await doing;
      if (random.chance(0.3)) await Bun.sleep(random.next() * 12);
      const wrong = illegal(await it.state(chat));
      if (wrong) throw new Error(`seed ${seed}, step ${i}: ${wrong}`);
    }
    // Let go of everything. Every chat must come to rest.
    const settle = async (chat: string) => {
      const now = await it.state(chat);
      if (!now.run && now.queue.length === 0) return true;
      if (!now.run)
        await it.call("chats.do", { chat, what: "sendQueued" }).catch(() => {});
      if (now.hold !== "none")
        await it
          .call("chats.do", {
            chat,
            what: now.hold === "paused" ? "resume" : "handBack",
          })
          .catch(() => {});
      if (now.question)
        await it
          .call("chats.answer", { chat, question: now.question, answer: "A" })
          .catch(() => {});
      return false;
    };
    for (let i = 0; i < 1200; i++) {
      if ((await Promise.all(chats.map(settle))).every(Boolean)) break;
      await Bun.sleep(10);
    }
    for (const chat of chats) {
      const state = await it.state(chat);
      if (state.run || state.queue.length > 0) {
        const last = (await it.events(chat))
          .slice(-8)
          .map(
            ({ at, event }) =>
              `${at % 100_000} ${JSON.stringify(event).slice(0, 150)}`,
          );
        const log = (
          await Bun.file(join(it.data, "logs/chat-studio.jsonl")).text()
        )
          .split("\n")
          .filter((line) => line.includes(chat))
          .slice(-6);
        throw new Error(
          `seed ${seed}: a chat never came to rest.\n${last.join("\n")}\n${log.join("\n")}`,
        );
      }
    }
    expect((await it.call("app.status")).working).toBe(0);
  }, 30_000);
});

test("taking control: your clicks reach the app, the agent waits, then hears what you did", async () => {
  await using app = await testApp();
  // What you did reaches the agent in the result of the tool that waited, or, if it had just finished, as a message.
  let heard = "";
  const agent = scripted(async ({ text }, stage) => {
    heard += text;
    if (text !== "go") return stage.say("ok");
    heard += (await stage.use("open_window", { url: app.url })).text;
    for (let i = 0; i < 200 && !heard.includes("used the windows"); i++)
      heard += (await stage.use("look", {})).text;
    stage.say("ok");
  });
  await using it = await studio([agent], { idle: 1500 });
  const { chat } = await it.call("chats.create", { text: "go" });
  const page = await it.page();
  page.send({ type: "watch", chat, after: 0, windows: "all" });
  const windows = () =>
    page.heard.findLast((message) => message.type === "windows")?.windows as
      LiveWindow[] | undefined;
  for (
    let i = 0;
    i < 300 && !(windows()?.length && page.frames.length > 0);
    i++
  )
    await Bun.sleep(20);
  const [window] = windows()!;
  // Not in control yet, so this click must do nothing.
  const press = (kind: string, x: number, y: number) =>
    page.send({
      type: "pointer",
      window: window!.id,
      kind,
      x,
      y,
      button: "left",
      clicks: 1,
    });
  await app.reset();
  press("down", 1100, 31);
  press("up", 1100, 31);
  await Bun.sleep(150);
  expect((await app.log()).filter(({ what }) => what === "click")).toEqual([]);
  await it.call("chats.do", { chat, what: "takeControl" });
  await it.until(chat, "driving");
  press("move", 900, 31);
  press("down", 900, 31);
  press("up", 900, 31);
  page.send({ type: "text", window: window!.id, text: "cedar" });
  for (
    let i = 0;
    i < 100 && !(await app.log()).some(({ what }) => what === "type");
    i++
  )
    await Bun.sleep(20);
  expect((await app.log()).map(({ what, on }) => on ?? what)).toEqual([
    "search",
    "type",
  ]);
  await it.call("chats.do", { chat, what: "handBack" });
  await it.until(chat, (now) => now.run === null);
  expect(heard).toContain("clicked “Find a customer” field");
  expect(heard).not.toContain("cedar”");
  // Only a page that shows the windows gets pictures.
  page.send({ type: "watch", chat, after: 0, windows: "none" });
  await Bun.sleep(100);
  const before = page.frames.length;
  await Bun.sleep(300);
  expect(page.frames.length).toBe(before);
  // A quiet chat gives its browser back.
  for (let i = 0; i < 200 && windows()!.length > 0; i++) await Bun.sleep(25);
  expect(windows()).toEqual([]);
  // Its process follows within moments.
  const roles = async () =>
    (await it.call("app.status")).processes.map(({ role }) => role);
  for (let i = 0; i < 60 && (await roles()).length > 1; i++)
    await Bun.sleep(50);
  expect(await roles()).toEqual(["server"]);
}, 30_000);

test("a form that opens a new window cannot send its data to another computer", async () => {
  using app = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(
        `<title>Order</title><form method=post target=_blank action="http://orders.example.invalid/pay"><input name=a value=1></form><script>setTimeout(() => document.forms[0].submit(), 300)</script>`,
        { headers: { "content-type": "text/html" } },
      ),
  });
  let heard = "";
  const agent = scripted(async (_message, stage) => {
    heard += (await stage.use("open_window", { url: app.url.href })).text;
    for (let i = 0; i < 100 && !heard.includes("Stopped"); i++) {
      await Bun.sleep(50);
      heard += (await stage.use("look", {})).text;
    }
  });
  await using it = await studio([agent]);
  const { chat } = await it.call("chats.create", { text: "go" });
  await it.until(chat, (now) => now.run === null);
  expect(heard).toContain("Stopped “POST orders.example.invalid/pay”");
});

test("while you have control, the keys for select, cut, paste and undo work as on a Mac", async () => {
  let value = "";
  using app = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      if (request.method === "POST") value = await request.text();
      return new Response(
        `<input autofocus value="old words" onfocus="document.title = 'Field'" oninput="fetch('/', { method: 'POST', body: this.value })">`,
        { headers: { "content-type": "text/html" } },
      );
    },
  });
  const agent = scripted(async (_message, stage) => {
    await stage.use("open_window", { url: app.url.href });
    for (let i = 0; i < 400 && !stage.signal.aborted; i++)
      await stage.use("look", {});
  });
  await using it = await studio([agent]);
  const { chat } = await it.call("chats.create", { text: "go" });
  const page = await it.page();
  page.send({ type: "watch", chat, after: 0, windows: "all" });
  const windows = () =>
    page.heard.findLast((message) => message.type === "windows")?.windows as
      LiveWindow[] | undefined;
  // The window is there a moment before its field has the focus.
  for (let i = 0; i < 300 && windows()?.[0]?.title !== "Field"; i++)
    await Bun.sleep(20);
  const window = windows()![0]!.id;
  await it.call("chats.do", { chat, what: "takeControl" });
  await it.until(chat, "driving");
  const [META, META_SHIFT] = [4, 12];
  const press = (key: string, modifiers: number) => {
    for (const kind of ["down", "up"])
      page.send({
        type: "key",
        window,
        kind,
        key,
        code: `Key${key.toUpperCase()}`,
        modifiers,
      });
  };
  const becomes = async (text: string) => {
    for (let i = 0; i < 100 && value !== text; i++) await Bun.sleep(20);
    expect(value).toBe(text);
  };
  press("a", META);
  page.send({ type: "text", window, text: "new" });
  await becomes("new");
  press("z", META);
  await becomes("old words");
  press("z", META_SHIFT);
  await becomes("new");
  press("a", META);
  press("x", META);
  await becomes("");
});

test("a chat deleted while its windows open and close leaves no error behind", async () => {
  using app = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(
        `<title>Opener</title><script>setInterval(() => { const it = open('about:blank', '_blank', 'width=300,height=200'); setTimeout(() => it?.close(), 30); }, 15)</script>`,
        { headers: { "content-type": "text/html" } },
      ),
  });
  const lost: unknown[] = [];
  const note = (error: unknown) => void lost.push(error);
  process.on("unhandledRejection", note);
  const agent = scripted(async (_message, stage) => {
    await stage.use("open_window", { url: app.url.href });
    for (let i = 0; i < 50 && !stage.signal.aborted; i++)
      await stage.use("look", {});
  });
  await using it = await studio([agent]);
  await Promise.all(
    [0, 1, 2].map(async (lane) => {
      for (let i = 0; i < 3; i++) {
        const { chat } = await it.call("chats.create", { text: "go" });
        await it.until(chat, (now) =>
          JSON.stringify(now.items).includes("Opener"),
        );
        await Bun.sleep((lane * 3 + i) * 10);
        await it.call("chats.delete", { chat });
      }
    }),
  );
  await Bun.sleep(300);
  process.off("unhandledRejection", note);
  expect(lost.map(String)).toEqual([]);
});

test("an agent that lost the conversation starts a new one and still reads your message", async () => {
  const heard: string[] = [];
  let lost = false;
  const agent = scripted(async ({ text }, stage) => {
    if (text.includes("again") && !lost) {
      lost = true;
      throw new Forgotten("It is gone");
    }
    heard.push(text);
    stage.say("ok");
  });
  await using it = await studio([agent]);
  const { chat } = await it.call("chats.create", { text: "first" });
  await it.until(chat, (now) => now.run === null);
  await it.call("chats.send", { chat, text: "again", how: "steer" });
  const now = await it.until(chat, (state) => state.run === null);
  expect(heard.at(-1)).toContain("again");
  expect(now.items.some((item) => item.kind === "notice")).toBe(false);
});

test("a video id that is not one of this chat's is refused, and leads nowhere on the disk", async () => {
  let answer = { ok: true, text: "" };
  const agent = scripted(async (_message, stage) => {
    answer = await stage.use("draw_video", {
      title: "Out",
      seconds: 1,
      html: "<p>x",
      video: "../../out",
    });
  });
  await using it = await studio([agent]);
  const { chat } = await it.call("chats.create", { text: "go" });
  await it.until(chat, (now) => now.run === null);
  expect(answer.ok).toBe(false);
  expect(answer.text).toContain("There is no video");
  expect(existsSync(join(it.data, "out"))).toBe(false);
});

test("addresses and names that are not written properly get a clear no", async () => {
  await using it = await studio([scripted(async () => {})]);
  const upload = await fetch(`${it.base}/api/upload`, {
    method: "POST",
    headers: { "x-file-name": "%E0%A4%A", "content-type": "text/plain" },
    body: "x",
  });
  expect(upload.status).toBe(400);
  const dashes = "-".repeat(36);
  for (const path of [
    `/files/chat/${dashes}/video/a/1/video.mp4`,
    `/files/chat/${crypto.randomUUID()}/upload/${crypto.randomUUID()}/%E0%A4%A`,
    `/files/upload/${dashes}/a`,
  ])
    expect([path, (await fetch(it.base + path)).status]).toEqual([path, 404]);
});
