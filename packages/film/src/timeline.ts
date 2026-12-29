import type {
  Action,
  Box,
  RecordedEdit,
  Shot,
  Take,
  TakeWindow,
  Zoom,
} from "@chat-studio/contracts";

import { mix, progress } from "./motion";

/** The title bar drawn above each window, in the window's own pixels. */
export const BAR = 38;
const MOVE = 700;
const CAPTION_FADE = 260;
const PRESS = 480;

/** Where a window sits in the picture. `scale` is picture pixels per window pixel. */
export interface Placed {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

interface Arrangement {
  /** Milliseconds from the start of the video. */
  at: number;
  windows: Map<string, Placed>;
}

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

export interface FrameScene {
  shot: Shot;
  take: Take;
  /** Milliseconds into the take. The picture of each window is the last one from before this. */
  takeTime: number;
  windows: { window: TakeWindow; place: Placed; focused: boolean }[];
  camera: Camera;
  cursor: { x: number; y: number } | null;
  /** 0 when a click lands, 1 when its effect is over. */
  press: number;
  caption: { text: string; opacity: number } | null;
}

const spanLength = (shot: Shot) =>
  shot.spans.reduce((sum, span) => sum + (span.to - span.from) / span.rate, 0);

/** Whole frames, so a shot's picture never depends on what comes before it. */
export const framesOf = (shot: Shot, fps: number) =>
  Math.max(1, Math.round(((spanLength(shot) + shot.hold) * fps) / 1000));

/** The moment of the take shown `time` milliseconds into the shot. */
export function takeTimeAt(shot: Shot, time: number): number {
  let left = Math.max(0, time);
  for (const span of shot.spans) {
    const length = (span.to - span.from) / span.rate;
    if (left < length) return span.from + left * span.rate;
    left -= length;
  }
  return shot.spans.at(-1)?.to ?? 0;
}

/** When a moment of the take is shown, in milliseconds into the shot. Null when it was cut. */
export function shotTimeAt(shot: Shot, takeTime: number): number | null {
  let before = 0;
  for (const span of shot.spans) {
    if (takeTime >= span.from && takeTime <= span.to)
      return before + (takeTime - span.from) / span.rate;
    before += (span.to - span.from) / span.rate;
  }
  return null;
}

export interface Placement {
  shot: Shot;
  take: Take;
  /** Milliseconds from the start of the video, and the first frame. */
  start: number;
  firstFrame: number;
  frames: number;
}

const visibleAt = (take: Take, time: number) =>
  take.windows.filter(
    (window) =>
      window.openedAt <= time &&
      (window.closedAt === null || window.closedAt > time),
  );

const actionsIn = (shot: Shot, take: Take) => {
  const from = shot.spans[0]?.from ?? 0;
  const to = shot.spans.at(-1)?.to ?? 0;
  return take.actions.filter((action) => action.at >= from && action.at <= to);
};

const POINTED = new Set(["click", "drag", "select", "type"]);
/** Whether an action shows as a click. Typing starts with one. */
export const isClick = (action: Action) =>
  action.point !== undefined && POINTED.has(action.kind);

/** Works out the whole video once. After that, any frame can be asked for in any order. */
export class Timeline {
  readonly placements: Placement[];
  readonly frames: number;
  readonly length: number;
  readonly #arrangements: Arrangement[] = [];

  constructor(
    readonly edit: RecordedEdit,
    takes: ReadonlyMap<string, Take>,
  ) {
    let firstFrame = 0;
    this.placements = edit.shots.map((shot) => {
      const take = takes.get(shot.take);
      if (!take) throw new Error(`The footage for “${shot.title}” is missing.`);
      const frames = framesOf(shot, edit.fps);
      const placement: Placement = {
        shot,
        take,
        firstFrame,
        frames,
        start: (firstFrame * 1000) / edit.fps,
      };
      firstFrame += frames;
      return placement;
    });
    this.frames = firstFrame;
    this.length = (firstFrame * 1000) / edit.fps;
    for (const placement of this.placements) this.#arrange(placement);
  }

  /** One arrangement per shot, and one more each time a window opens, closes or gets the attention. */
  #arrange({ shot, take, start }: Placement) {
    const from = shot.spans[0]?.from ?? 0;
    const to = shot.spans.at(-1)?.to ?? 0;
    const changes = [
      ...take.windows.flatMap((window) => [
        window.openedAt,
        window.closedAt ?? Infinity,
      ]),
      ...switchesIn(shot, take),
    ]
      .filter((time) => time > from && time < to)
      .sort((a, b) => a - b);
    for (const time of [from, ...changes]) {
      const shown = visibleAt(take, time);
      const at = start + (shotTimeAt(shot, time) ?? 0);
      const windows = arrange(this.edit, shot, take, shown, time);
      const last = this.#arrangements.at(-1);
      if (last && same(last.windows, windows)) continue;
      this.#arrangements.push({ at, windows });
    }
  }

  placementAt(time: number): Placement {
    return (
      this.placements.findLast(({ start }) => start <= time + 0.001) ??
      this.placements[0]!
    );
  }

  /** Each click, in milliseconds from the start of the video. */
  clicks(): { at: number; action: Action }[] {
    return this.placements.flatMap(({ shot, take, start }) =>
      actionsIn(shot, take)
        .filter(isClick)
        .flatMap((action) => {
          const at = shotTimeAt(shot, action.at);
          return at === null ? [] : [{ at: start + at, action }];
        }),
    );
  }

  /** What the shot's picture depends on besides itself: how the windows stood before it. */
  entering(placement: Placement) {
    const before = this.#arrangements.findLast(
      ({ at }) => at < placement.start - 0.001,
    );
    const previous =
      this.edit.shots[this.edit.shots.indexOf(placement.shot) - 1];
    const following =
      this.edit.shots[this.edit.shots.indexOf(placement.shot) + 1];
    return {
      windows: before ? [...before.windows] : [],
      captionBefore: previous?.caption ?? null,
      captionAfter: following?.caption ?? null,
      camera: before ? this.#cameraAt(placement.start - 1) : null,
    };
  }

  #windowsAt(time: number): Map<string, Placed> {
    const index = Math.max(
      0,
      this.#arrangements.findLastIndex(({ at }) => at <= time + 0.001),
    );
    const now = this.#arrangements[index]!;
    const before = this.#arrangements[index - 1];
    if (!before) return now.windows;
    const p = progress(time, now.at, MOVE);
    const placed = new Map<string, Placed>();
    for (const [id, to] of now.windows) {
      const from = before.windows.get(id) ?? appearing(to);
      placed.set(id, blend(from, to, p));
    }
    if (p < 1)
      for (const [id, from] of before.windows)
        if (!now.windows.has(id))
          placed.set(id, blend(from, appearing(from), p));
    return placed;
  }

  #cameraAt(time: number): Camera {
    const { shot, take, start } = this.placementAt(time);
    const { width, height } = this.edit;
    const still: Camera = { x: width / 2, y: height / 2, scale: 1 };
    const local = time - start;
    const end = spanLength(shot) + shot.hold;
    let camera = still;
    for (const zoom of shot.zooms) {
      const window = take.windows.find(({ id }) => id === zoom.window);
      const place = this.#windowsAt(time).get(zoom.window);
      if (!window || !place) continue;
      const from =
        zoom.from === undefined ? 0 : (shotTimeAt(shot, zoom.from) ?? 0);
      const to =
        zoom.to === undefined ? end : (shotTimeAt(shot, zoom.to) ?? end);
      const p =
        progress(local, from, MOVE) *
        (1 - progress(local, Math.max(from + MOVE, to - MOVE), MOVE));
      if (p > 0)
        camera = blendCamera(camera, lookAt(this.edit, place, zoom), p);
    }
    return camera;
  }

  /** The picture `time` milliseconds into the video. The same time always gives the same picture. */
  sceneAt(time: number): FrameScene {
    const placement = this.placementAt(time);
    const { shot, take, start } = placement;
    const local = time - start;
    const takeTime = takeTimeAt(shot, local);
    const placed = this.#windowsAt(time);
    const camera = this.#cameraAt(time);
    const focus = focusOf(shot, take, takeTime);
    const windows = take.windows.flatMap((window) => {
      const place = placed.get(window.id);
      return place ? [{ window, place, focused: window.id === focus }] : [];
    });
    // The focused window is drawn last, on top of the others.
    windows.sort((a, b) => Number(a.focused) - Number(b.focused));
    const click = actionsIn(shot, take).findLast(
      (action) => isClick(action) && action.at <= takeTime,
    );
    const pressed = click ? shotTimeAt(shot, click.at) : null;
    return {
      shot,
      take,
      takeTime,
      windows,
      camera,
      cursor: this.#cursorAt(take, takeTime, placed, camera),
      press: pressed === null ? 1 : Math.min(1, (local - pressed) / PRESS),
      caption: this.#captionAt(placement, local),
    };
  }

  #cursorAt(
    take: Take,
    takeTime: number,
    placed: ReadonlyMap<string, Placed>,
    camera: Camera,
  ) {
    const pointed = take.actions.filter((action) => action.point);
    const next = pointed.findIndex((action) => action.from > takeTime);
    const now = pointed[next < 0 ? pointed.length - 1 : next - 1];
    if (!now) return null;
    const toScreen = (window: string, point: { x: number; y: number }) => {
      const place = placed.get(window);
      if (!place) return { x: this.edit.width / 2, y: this.edit.height * 0.55 };
      return project(this.edit, camera, {
        x: place.x + point.x * place.scale,
        y: place.y + (point.y + BAR) * place.scale,
      });
    };
    const before = pointed[pointed.indexOf(now) - 1];
    const to = toScreen(now.window, now.point!);
    if (now.end && takeTime > now.at) {
      const end = toScreen(now.window, now.end);
      const p = progress(takeTime, now.at, now.to - now.at);
      return { x: mix(to.x, end.x, p), y: mix(to.y, end.y, p) };
    }
    const from = before
      ? toScreen(before.window, before.end ?? before.point!)
      : { x: to.x + this.edit.width * 0.12, y: to.y + this.edit.height * 0.16 };
    const p = progress(takeTime, now.from, now.at - now.from);
    return { x: mix(from.x, to.x, p), y: mix(from.y, to.y, p) };
  }

  #captionAt({ shot }: Placement, local: number): FrameScene["caption"] {
    if (!this.edit.captions || !shot.caption) return null;
    const { shots } = this.edit;
    const index = shots.indexOf(shot);
    const length = spanLength(shot) + shot.hold;
    const fadeIn =
      shots[index - 1]?.caption === shot.caption
        ? 1
        : progress(local, 120, CAPTION_FADE);
    const fadeOut =
      shots[index + 1]?.caption === shot.caption
        ? 0
        : progress(local, length - CAPTION_FADE, CAPTION_FADE);
    return { text: shot.caption, opacity: fadeIn * (1 - fadeOut) };
  }
}

const appearing = (place: Placed): Placed => ({
  ...place,
  y: place.y + 26,
  opacity: 0,
});

const blend = (from: Placed, to: Placed, p: number): Placed => ({
  x: mix(from.x, to.x, p),
  y: mix(from.y, to.y, p),
  scale: mix(from.scale, to.scale, p),
  opacity: mix(from.opacity, to.opacity, p),
});

const blendCamera = (from: Camera, to: Camera, p: number): Camera => ({
  x: mix(from.x, to.x, p),
  y: mix(from.y, to.y, p),
  scale: mix(from.scale, to.scale, p),
});

const same = (one: Map<string, Placed>, other: Map<string, Placed>) =>
  one.size === other.size &&
  [...one].every(([id, a]) => {
    const b = other.get(id);
    return (
      b &&
      a.x === b.x &&
      a.y === b.y &&
      a.scale === b.scale &&
      a.opacity === b.opacity
    );
  });

export const project = (
  { width, height }: { width: number; height: number },
  camera: Camera,
  point: { x: number; y: number },
) => ({
  x: (point.x - camera.x) * camera.scale + width / 2,
  y: (point.y - camera.y) * camera.scale + height / 2,
});

/** The camera that shows one part of a window large, but never so large that the footage turns soft. */
function lookAt(edit: RecordedEdit, place: Placed, zoom: Zoom): Camera {
  const box: Box = {
    x: place.x + zoom.box.x * place.scale,
    y: place.y + (zoom.box.y + BAR) * place.scale,
    width: zoom.box.width * place.scale,
    height: zoom.box.height * place.scale,
  };
  const fit = Math.min(
    (edit.width * 0.84) / box.width,
    (edit.height * 0.66) / box.height,
  );
  const scale = Math.min(Math.max(fit, 1), 2.4 / place.scale, 3.2);
  const halfWidth = edit.width / 2 / scale;
  const halfHeight = edit.height / 2 / scale;
  const within = (value: number, half: number, size: number) =>
    Math.min(Math.max(value, half), size - half);
  // The caption sits at the bottom, so the subject goes a little above the middle.
  const lift = edit.captions ? edit.height * 0.05 : 0;
  return {
    x: within(box.x + box.width / 2, halfWidth, edit.width),
    y: within(
      box.y + box.height / 2 + lift / scale,
      halfHeight,
      edit.height + lift / scale,
    ),
    scale,
  };
}

function focusOf(shot: Shot, take: Take, time: number): string | undefined {
  const actions = actionsIn(shot, take);
  const now = actions.findLast((action) => action.from <= time) ?? actions[0];
  if (now) return now.window;
  const before = take.actions.findLast((action) => action.at <= time);
  return before?.window ?? visibleAt(take, time)[0]?.id;
}

/** Just before the work moves to another window, so the eye is there first. Quick visits do not count. */
function switchesIn(shot: Shot, take: Take): number[] {
  const actions = actionsIn(shot, take).filter(({ kind }) => kind !== "wait");
  return actions.slice(1).flatMap((action, index) => {
    if (action.window === actions[index]!.window) return [];
    const stays = actions
      .slice(index + 1)
      .findIndex((later) => later.window !== action.window);
    const until = stays < 0 ? Infinity : actions[index + 1 + stays]!.from;
    return until - action.from < 700 ? [] : [action.from + 1];
  });
}

function arrange(
  edit: RecordedEdit,
  shot: Shot,
  take: Take,
  shown: TakeWindow[],
  time: number,
): Map<string, Placed> {
  const { width, height } = edit;
  const tall = height > width;
  const margin = Math.round(Math.min(width, height) * 0.045);
  const bottom = edit.captions
    ? Math.round(height * (tall ? 0.14 : 0.125))
    : margin;
  const area: Box = {
    x: margin,
    y: margin,
    width: width - margin * 2,
    height: height - margin - bottom,
  };
  const fit = (window: TakeWindow, box: Box, opacity = 1): Placed => {
    const scale = Math.min(
      box.width / window.width,
      box.height / (window.height + BAR),
    );
    return {
      x: box.x + (box.width - window.width * scale) / 2,
      y: box.y + (box.height - (window.height + BAR) * scale) / 2,
      scale,
      opacity,
    };
  };
  if (shown.length === 0) return new Map();
  if (shown.length === 1)
    return new Map([[shown[0]!.id, fit(shown[0]!, area)]]);

  const used = new Set(actionsIn(shot, take).map((action) => action.window));
  const inUse = shown.filter((window) => used.has(window.id));
  // Side by side, windows keep their real proportions, as on a desk.
  const placed = new Map<string, Placed>();
  const pair = shot.layout === "split" || inUse.length < 2 ? shown : inUse;
  const gap = margin * 0.6;
  const along = pair.reduce(
    (sum, window) => sum + (tall ? window.height + BAR : window.width),
    0,
  );
  const across = Math.max(
    ...pair.map((window) => (tall ? window.width : window.height + BAR)),
  );
  const unit = Math.min(width, height) / 1080;
  const [room, depth] = tall
    ? [area.height, area.width]
    : [area.width, area.height];
  const together = Math.min(
    (room - gap * (pair.length - 1)) / along,
    depth / across,
    1.5 * unit,
  );
  // Too small to read? Then the one in use is large, and the picture follows it.
  if (
    shot.layout === "split" ||
    (shot.layout === "auto" && inUse.length > 1 && together >= 0.78 * unit)
  ) {
    let at = (room - along * together - gap * (pair.length - 1)) / 2;
    for (const window of pair) {
      const [w, h] = [
        window.width * together,
        (window.height + BAR) * together,
      ];
      placed.set(window.id, {
        x: area.x + (tall ? (area.width - w) / 2 : at),
        y: area.y + (tall ? at : (area.height - h) / 2),
        scale: together,
        opacity: 1,
      });
      at += (tall ? h : w) + gap;
    }
    return placed;
  }
  const focus = focusOf(shot, take, Math.max(time, shot.spans[0]?.from ?? 0));
  const main = shown.find((window) => window.id === focus) ?? shown[0]!;
  const others = shown.filter((window) => window !== main);
  const mainShare = tall ? 0.7 : 0.73;
  placed.set(
    main.id,
    fit(
      main,
      tall
        ? { ...area, height: area.height * mainShare }
        : {
            ...area,
            x: area.x + area.width * (1 - mainShare),
            width: area.width * mainShare,
          },
    ),
  );
  others.forEach((window, index) => {
    const share = 1 / others.length;
    placed.set(
      window.id,
      fit(
        window,
        tall
          ? {
              x: area.x + area.width * share * index,
              y: area.y + area.height * (mainShare + 0.02),
              width: area.width * share * 0.94,
              height: area.height * (1 - mainShare - 0.02),
            }
          : {
              x: area.x,
              y: area.y + area.height * share * index,
              width: area.width * (1 - mainShare - 0.015),
              height: area.height * share * 0.94,
            },
        0.6,
      ),
    );
  });
  return placed;
}
