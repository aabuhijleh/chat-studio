import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import {
  DEFAULT_LOOK,
  type RecordedEdit,
  type Take,
} from "@chat-studio/contracts";
import { cut, Timeline } from "@chat-studio/film";

import { Chrome } from "../src/browser/chrome";
import { Hand } from "../src/browser/hand";
import { record, type ScriptStep } from "../src/browser/recorder";
import { type Made, Maker } from "../src/video/maker";
import { Renderer } from "../src/video/renderer";
import { bench, pixels, probe, scratch, sound, testApp } from "./kit";

const STEPS: ScriptStep[] = [
  {
    id: "add",
    title: "Add an invoice",
    caption: "Add an invoice in its own window",
    narration: "",
    actions: [
      { do: "click", on: "getByRole('button', { name: 'New invoice' })" },
      {
        do: "type",
        into: "getByLabel('Customer')",
        text: "Delta Foods",
        window: "New invoice",
      },
      {
        do: "type",
        into: "getByLabel('Amount')",
        text: "$75.00",
        window: "New invoice",
      },
      {
        do: "click",
        on: "getByRole('button', { name: 'Save invoice' })",
        window: "New invoice",
      },
    ],
  },
  {
    id: "pay",
    title: "Mark one paid",
    caption: "Mark a bill as paid",
    narration: "",
    actions: [
      {
        do: "click",
        on: "getByRole('button', { name: 'Mark Acme Supplies paid' })",
        window: "Ledger",
      },
    ],
  },
  {
    id: "send",
    title: "Send the rest",
    caption: "Send everything at once",
    narration: "",
    actions: [
      {
        do: "click",
        on: "getByRole('button', { name: 'Send all' })",
        window: "Ledger",
      },
      { do: "wait", text: "All sent" },
    ],
  },
];

const folder = scratch("recording");
const { processes, log } = bench(folder.path);
const renderer = new Renderer(processes, log);
const maker = new Maker(renderer, processes, log);
let take: Take;
let made: Made;
let edit: RecordedEdit;
let clicks: Awaited<ReturnType<Awaited<ReturnType<typeof testApp>>["log"]>>;
const options = () => ({
  chat: "c",
  folder: folder.path,
  id: "v",
  version: 1,
  edit,
  speak: null,
  signal: new AbortController().signal,
  progress: () => {},
});

beforeAll(async () => {
  await using app = await testApp();
  const chrome = await Chrome.start({
    stateFile: join(folder.path, "state.json"),
    processes,
    chat: "c",
    log,
    events: { windows() {}, lost() {} },
  });
  const hand = new Hand(chrome, { gate: async () => {}, pointer() {} });
  await chrome.open(app.url);
  await app.reset();
  take = await record(chrome, hand, {
    id: "t1",
    folder: join(folder.path, "footage/t1"),
    steps: STEPS,
    fps: 60,
    progress() {},
  });
  await chrome.close();
  clicks = (await app.log()).filter((entry) => entry.what === "click");
  edit = {
    kind: "recorded",
    title: "Ledger",
    width: 1920,
    height: 1080,
    fps: 60,
    look: {
      ...DEFAULT_LOOK,
      cursor: { ...DEFAULT_LOOK.cursor, shape: "spot", color: "#ff00ff" },
    },
    captions: true,
    voice: null,
    shots: cut(take),
  };
  made = await maker.make(options());
}, 40_000);
afterAll(async () => {
  await renderer.close();
  await processes.sweep(true);
  await folder[Symbol.asyncDispose]();
});

test("the agent's list of actions matches what the app saw", () => {
  const mine = take.actions.filter((action) => action.point);
  expect(mine.length).toBe(clicks.length);
  mine.forEach((action, i) => {
    const seen = clicks[i]!;
    expect(Math.abs(action.point!.x - seen.x!)).toBeLessThanOrEqual(1);
    expect(Math.abs(action.point!.y - seen.y!)).toBeLessThanOrEqual(1);
    // Within two pictures of a 60 frames per second video.
    expect(Math.abs(take.startedAt + action.at - seen.stamp!)).toBeLessThan(34);
  });
});

test("both windows were filmed at full sharpness, with almost no late pictures", () => {
  expect(take.windows.map(({ title }) => title)).toEqual([
    "Ledger",
    "New invoice",
  ]);
  expect(take.windows[1]).toMatchObject({
    width: 560,
    height: 460,
    opener: take.windows[0]!.id,
  });
  expect(take.windows[1]!.closedAt).toBeGreaterThan(take.windows[1]!.openedAt);
  expect(take.dropped).toBeLessThan(6);
});

test("the file has the right length, size and sound", async () => {
  const { video, audio } = await probe(made.file);
  const timeline = new Timeline(edit, new Map([[take.id, take]]));
  expect(video).toMatchObject({
    codec_name: "h264",
    width: 1920,
    height: 1080,
    avg_frame_rate: "60/1",
    pix_fmt: "yuv420p",
    color_space: "bt709",
  });
  expect(Number(video.nb_read_frames)).toBe(timeline.frames);
  expect(audio).toMatchObject({ codec_name: "aac" });
  expect(
    Math.abs(Number(audio!.duration) - timeline.length / 1000),
  ).toBeLessThan(0.05);
});

test("every click in the video is where and when the app was clicked", async () => {
  const timeline = new Timeline(edit, new Map([[take.id, take]]));
  const track = await sound(made.file);
  for (const { at, action } of timeline.clicks()) {
    const time = at + 40;
    const { cursor } = timeline.sceneAt(time);
    const picture = await pixels(made.file, time / 1000, 1920, 1080);
    // The middle of a round cursor in a color nothing else has.
    let [x, y, n] = [0, 0, 0];
    for (let row = 0; row < 1080; row += 2)
      for (let column = 0; column < 1920; column += 2) {
        const [r, g, b] = picture.at(column, row);
        if (r > 225 && g < 45 && b > 225) {
          x += column;
          y += row;
          n++;
        }
      }
    expect(n).toBeGreaterThan(8);
    expect(Math.hypot(x / n - cursor!.x, y / n - cursor!.y)).toBeLessThan(4);
    // The click is heard within 25 ms of being seen.
    const from = Math.round((at / 1000 - 0.1) * 44_100);
    const loud = track
      .slice(from, from + 13_230)
      .findIndex((value) => Math.abs(value) > 0.02);
    expect(Math.abs(loud / 44_100 - 0.1)).toBeLessThan(0.025);
    expect(action.label).toBeTruthy();
  }
}, 30_000);

test("changing one shot draws only that shot, and the others stay the same to the pixel", async () => {
  const before = new Timeline(edit, new Map([[take.id, take]]));
  const changed: RecordedEdit = {
    ...edit,
    shots: edit.shots.map((shot) =>
      shot.id === "pay"
        ? {
            ...shot,
            zooms: [
              {
                window: take.windows[0]!.id,
                box: { x: 700, y: 60, width: 500, height: 200 },
              },
            ],
            hold: 500,
          }
        : shot,
    ),
  };
  const second = await maker.make({ ...options(), version: 2, edit: changed });
  expect(second.drawn).toContain("pay");
  expect(second.drawn).not.toContain("add");
  const after = new Timeline(changed, new Map([[take.id, take]]));
  const compare = async (index: number, share: number) => {
    const [a, b] = [before.placements[index]!, after.placements[index]!];
    const frame = Math.floor(a.frames * share);
    const [one, other] = await Promise.all([
      pixels(made.file, (a.firstFrame + frame + 0.5) / 60, 480, 270),
      pixels(second.file, (b.firstFrame + frame + 0.5) / 60, 480, 270),
    ]);
    return (
      one.data.reduce(
        (sum, value, i) => sum + Math.abs(value - other.data[i]!),
        0,
      ) / one.data.length
    );
  };
  expect(await compare(0, 0.4)).toBe(0);
  expect(await compare(1, 0.6)).toBeGreaterThan(3);
}, 30_000);

test("packed footage is much smaller, and a shot drawn from it looks the same", async () => {
  const at = join(folder.path, "footage/t1");
  const size = async () =>
    (
      await Promise.all(
        (await readdir(at)).map(
          async (name) => (await stat(join(at, name))).size,
        ),
      )
    ).reduce((sum, each) => sum + each, 0);
  const before = await size();
  const reference = await maker.make({
    ...options(),
    version: 3,
    edit: {
      ...edit,
      shots: edit.shots.map((shot) => ({ ...shot, hold: shot.hold + 200 })),
    },
  });
  await maker.pack("c", folder.path, new AbortController().signal);
  expect((await readdir(at)).filter((name) => name.endsWith(".mjpeg"))).toEqual(
    [],
  );
  expect(await size()).toBeLessThan(before / 4);
  // Another id, so no part that was drawn before can be used again.
  const again = await maker.make({
    ...options(),
    id: "w",
    version: 1,
    edit: {
      ...edit,
      shots: edit.shots.map((shot) => ({ ...shot, hold: shot.hold + 200 })),
    },
  });
  const [one, other] = await Promise.all([
    pixels(reference.file, 3, 960, 540),
    pixels(again.file, 3, 960, 540),
  ]);
  const difference =
    one.data.reduce(
      (sum, value, i) => sum + Math.abs(value - other.data[i]!),
      0,
    ) / one.data.length;
  expect(difference).toBeLessThan(1);
}, 40_000);
