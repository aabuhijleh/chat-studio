import { describe, expect, test } from "bun:test";

import {
  type Action,
  DEFAULT_LOOK,
  type RecordedEdit,
  type Take,
} from "@chat-studio/contracts";

import { cut, paceOf } from "./director";
import { Timeline } from "./timeline";

const action = (
  id: string,
  step: string,
  window: string,
  at: number,
  x: number,
  y: number,
): Action => ({
  id,
  step,
  window,
  kind: "click",
  label: id,
  from: at - 600,
  at,
  to: at + 100,
  point: { x, y },
  box: { x: x - 20, y: y - 10, width: 40, height: 20 },
});
const take: Take = {
  id: "t1",
  startedAt: 0,
  length: 20_000,
  dropped: 0,
  windows: [
    {
      id: "main",
      title: "Main",
      opener: null,
      width: 1280,
      height: 800,
      openedAt: 0,
      closedAt: null,
    },
    {
      id: "popup",
      title: "Documents",
      opener: "main",
      width: 700,
      height: 500,
      openedAt: 9000,
      closedAt: null,
    },
  ],
  actions: [
    action("search", "find", "main", 1500, 200, 100),
    {
      id: "load",
      step: "find",
      window: "main",
      kind: "wait",
      label: "Wait",
      from: 2000,
      at: 2000,
      to: 6000,
    },
    action("open", "find", "main", 7000, 300, 200),
    action("tag", "tag", "popup", 11_000, 350, 250),
    action("save", "tag", "popup", 13_500, 400, 300),
    action("publish", "publish", "main", 17_000, 1200, 60),
  ],
  steps: [
    {
      id: "find",
      title: "Find",
      caption: "Find it",
      narration: "",
      from: 0,
      to: 9500,
    },
    {
      id: "tag",
      title: "Tag",
      caption: "Tag it",
      narration: "",
      from: 9500,
      to: 15_000,
    },
    {
      id: "publish",
      title: "Publish",
      caption: "Publish",
      narration: "",
      from: 15_000,
      to: 20_000,
    },
  ],
};
const edit = (): RecordedEdit => ({
  kind: "recorded",
  title: "V",
  width: 1920,
  height: 1080,
  fps: 60,
  look: DEFAULT_LOOK,
  captions: true,
  voice: null,
  shots: cut(take),
});
const takes = new Map([[take.id, take]]);

describe("cutting", () => {
  test("a long wait plays fast, and everything else at its own speed", () => {
    const spans = paceOf(
      take.steps[0]!,
      take.actions.filter(({ step }) => step === "find"),
    );
    expect(spans.some(({ rate }) => rate > 4)).toBe(true);
    expect(spans[0]!.from).toBe(0);
    expect(spans.at(-1)!.to).toBe(9500);
    // No gap and no overlap, so nothing is lost or shown twice.
    spans
      .slice(1)
      .forEach((span, i) => expect(span.from).toBeCloseTo(spans[i]!.to));
  });
});

describe("the picture", () => {
  test("puts the cursor exactly on what was clicked, at the moment of the click", () => {
    const timeline = new Timeline(edit(), takes);
    const clicks = timeline.clicks();
    expect(clicks.map((click) => click.action.id)).toEqual([
      "search",
      "open",
      "tag",
      "save",
      "publish",
    ]);
    for (const {
      at,
      action: { window, point },
    } of clicks) {
      const scene = timeline.sceneAt(at + 1);
      const { place } = scene.windows.find(
        (each) => each.window.id === window,
      )!;
      const x =
        (place.x + point!.x * place.scale - scene.camera.x) *
          scene.camera.scale +
        960;
      const y =
        (place.y + (point!.y + 38) * place.scale - scene.camera.y) *
          scene.camera.scale +
        540;
      expect(scene.cursor!.x).toBeCloseTo(x, 0);
      expect(scene.cursor!.y).toBeCloseTo(y, 0);
      expect(scene.press).toBeLessThan(0.02);
    }
  });

  test("the pointer and the windows never jump", () => {
    const timeline = new Timeline(edit(), takes);
    let before = timeline.sceneAt(0);
    for (let frame = 1; frame < timeline.frames; frame++) {
      const now = timeline.sceneAt((frame * 1000) / 60);
      if (before.cursor && now.cursor)
        expect(
          Math.hypot(
            now.cursor.x - before.cursor.x,
            now.cursor.y - before.cursor.y,
          ),
        ).toBeLessThan(150);
      for (const { window, place } of now.windows) {
        const last = before.windows.find(
          (each) => each.window.id === window.id,
        )?.place;
        if (last)
          expect(Math.hypot(place.x - last.x, place.y - last.y)).toBeLessThan(
            90,
          );
        else expect(place.opacity).toBeLessThan(0.1);
      }
      before = now;
    }
  });

  test("changing one shot leaves the pictures of the others alone", () => {
    const first = edit();
    const second: RecordedEdit = {
      ...first,
      shots: first.shots.map((shot) =>
        shot.id === "tag"
          ? { ...shot, caption: "New words", hold: 1500 }
          : shot,
      ),
    };
    const [one, other] = [
      new Timeline(first, takes),
      new Timeline(second, takes),
    ];
    const [a, b] = [one.placements[2]!, other.placements[2]!];
    expect(b.start).toBeGreaterThan(a.start);
    for (let frame = 0; frame < a.frames; frame += 7) {
      const t = (frame * 1000) / 60;
      const { shot: _a, ...left } = one.sceneAt(a.start + t);
      const { shot: _b, ...right } = other.sceneAt(b.start + t);
      expect(JSON.stringify(right, round)).toBe(JSON.stringify(left, round));
    }
  });
});
const round = (_: string, value: unknown) =>
  typeof value === "number" ? Math.round(value * 100) / 100 : value;
