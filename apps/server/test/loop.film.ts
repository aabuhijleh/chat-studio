import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { probe, testApp } from "./kit";
import { scripted, type Stage } from "./scripted-provider";
import { studio } from "./studio";

const must = async (result: ReturnType<Stage["use"]>) => {
  const { ok, text } = await result;
  if (!ok) throw new Error(text);
  return text;
};
const add = {
  id: "add",
  title: "Add",
  caption: "Add an invoice in its own window",
  actions: [
    { do: "click", on: "getByRole('button', { name: 'New invoice' })" },
    {
      do: "type",
      into: "getByLabel('Customer')",
      text: "Delta",
      window: "New invoice",
    },
    {
      do: "click",
      on: "getByRole('button', { name: 'Save invoice' })",
      window: "New invoice",
    },
  ],
};
const pay = {
  id: "pay",
  title: "Pay",
  caption: "Mark one as paid",
  actions: [
    {
      do: "click",
      on: "getByRole('button', { name: 'Mark Acme Supplies paid' })",
      window: "Ledger",
    },
  ],
};

test("ask, rehearse, record, reply, and only the named part is redone", async () => {
  await using app = await testApp();
  const agent = scripted(async ({ text }, stage) => {
    if (text.startsWith("Make")) {
      await must(
        stage.use("plan", {
          title: "Ledger tour",
          steps: ["Rehearse", "Record"],
        }),
      );
      const page = await must(
        stage.use("open_window", { url: app.url, why: "To see the app" }),
      );
      const ref = /button "New invoice" \[ref=(\w+)\]/.exec(page)![1]!;
      const rehearsed = await must(
        stage.use("act", { actions: [{ do: "click", on: ref }] }),
      );
      expect(rehearsed).toContain(
        "getByRole('button', { name: 'New invoice' })",
      );
      await must(
        stage.use("act", {
          actions: [{ do: "close", window: "New invoice" }],
          look: false,
        }),
      );
      await app.reset();
      await must(stage.use("begin_step", { step: 2 }));
      await must(
        stage.use("record", { title: "Ledger tour", steps: [add, pay] }),
      );
      stage.say("Here is the tour.");
    } else if (text.startsWith("Zoom")) {
      expect(text).toContain("video “ledger-tour” version 1");
      const result = await must(
        stage.use("edit_video", {
          video: "ledger-tour",
          change: "Closer on the paid button",
          shots: [{ shot: "pay", zoom: { action: "pay-4", close: 0.3 } }],
        }),
      );
      expect(result).toContain("Drawn now: pay.");
    } else {
      await app.reset();
      const result = await must(
        stage.use("record", {
          title: "Ledger tour",
          video: "ledger-tour",
          only: ["pay"],
          change: "Pay the other one",
          steps: [
            add,
            {
              ...pay,
              actions: [
                {
                  do: "click",
                  on: "getByRole('button', { name: 'Mark Cedar & Sons paid' })",
                  window: "Ledger",
                },
              ],
            },
          ],
        }),
      );
      expect(result).toContain("Drawn now: pay.");
    }
  });
  const project = await mkdtemp(join(tmpdir(), "ledger-"));
  await using it = await studio([agent], {
    settings: { videoSize: "1280×720", fps: "30" },
  });
  const { chat } = await it.call("chats.create", {
    text: `Make a tour of @${project}`,
  });
  let state = await it.until(chat, (now) => now.run === null, 40);
  expect(state.items.map(({ kind }) => kind)).toEqual([
    "user",
    "work",
    "video",
    "text",
  ]);
  expect(state).toMatchObject({ title: "Ledger tour", unseen: true });
  expect(state.place?.name).toBe(project.split("/").at(-1));
  const folder = join(it.data, "chats", chat);
  const { video } = await probe(
    join(folder, "videos/ledger-tour/v1/video.mp4"),
  );
  expect(video).toMatchObject({ width: 1280, height: 720 });
  expect((await readdir(join(folder, "moments"))).length).toBeGreaterThan(1);

  await it.call("chats.send", {
    chat,
    text: "Zoom in there",
    about: {
      label: "Ledger tour, at 0:06",
      video: { id: "ledger-tour", version: 1, at: 6 },
    },
  });
  await it.until(
    chat,
    (now) => now.run === null && now.videos.length === 2,
    25,
  );
  await it.call("chats.send", { chat, text: "Pay the other one instead" });
  state = await it.until(
    chat,
    (now) => now.run === null && now.videos.length === 3,
    40,
  );
  expect(state.videos.map(({ version, change }) => [version, change])).toEqual([
    [1, undefined],
    [2, "Closer on the paid button"],
    [3, "Pay the other one"],
  ]);
  expect(existsSync(join(folder, "footage"))).toBe(true);
}, 60_000);

test("an animation from scratch needs no app", async () => {
  const html = `<!doctype html><style>body{margin:0;background:#0b1020;color:#fff;font:700 120px system-ui;display:grid;place-items:center;height:100vh}div{animation:in 1s both cubic-bezier(.2,.8,.2,1)}@keyframes in{from{opacity:0;transform:translateY(80px)}}</style><div>Every number, traced</div>`;
  const agent = scripted(async (_, stage) => {
    const first = await stage.use("draw_video", {
      title: "Teaser",
      seconds: 2,
      html,
      sounds: [0.5],
      chapters: [{ at: 0, label: "Line" }],
    });
    expect(first.ok).toBe(true);
    // A page that fails is reported, not hidden.
    const broken = await stage.use("draw_video", {
      title: "Broken",
      seconds: 1,
      html: "<script>window.seek = () => { throw new Error('bad math') }</script>",
    });
    expect(broken.ok).toBe(false);
    expect(broken.text).toContain("bad math");
  });
  await using it = await studio([agent], {
    settings: { videoSize: "1280×720", fps: "30" },
  });
  const { chat } = await it.call("chats.create", { text: "Animate our line" });
  const state = await it.until(chat, (now) => now.run === null, 25);
  expect(state.videos).toHaveLength(1);
  expect(state.videos[0]).toMatchObject({ kind: "drawn", seconds: 2 });
}, 40_000);
