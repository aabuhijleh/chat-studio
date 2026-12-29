import { Schema } from "effect";

import { Look } from "./look";

const Point = { x: Schema.Finite, y: Schema.Finite };
export const Box = Schema.Struct({
  ...Point,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type Box = typeof Box.Type;

/** One thing done in a window. Times are milliseconds from the start of the take. */
export const Action = Schema.Struct({
  id: Schema.String,
  /** The step of the script it belongs to. */
  step: Schema.String,
  kind: Schema.Literals([
    "open",
    "click",
    "type",
    "press",
    "scroll",
    "hover",
    "select",
    "drag",
    "wait",
  ]),
  window: Schema.String,
  /** What a person would say it did, such as “Click Publish”. */
  label: Schema.String,
  /** When the pointer set off, when it acted, and when the action was over. */
  from: Schema.Finite,
  at: Schema.Finite,
  to: Schema.Finite,
  /** Where the pointer acted, in the window's own pixels. */
  point: Schema.optionalKey(Schema.Struct(Point)),
  /** Where a drag ended. */
  end: Schema.optionalKey(Schema.Struct(Point)),
  /** The element it acted on, so a zoom knows what to show. */
  box: Schema.optionalKey(Box),
  /** When each key went down. */
  keys: Schema.optionalKey(Schema.Array(Schema.Finite)),
});
export type Action = typeof Action.Type;

export const TakeWindow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  opener: Schema.NullOr(Schema.String),
  width: Schema.Finite,
  height: Schema.Finite,
  openedAt: Schema.Finite,
  closedAt: Schema.NullOr(Schema.Finite),
});
export type TakeWindow = typeof TakeWindow.Type;

export const TakeStep = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  caption: Schema.String,
  narration: Schema.String,
  from: Schema.Finite,
  to: Schema.Finite,
});
export type TakeStep = typeof TakeStep.Type;

/** The raw footage of one run through the script, and exactly what was done when. Never edited. */
export const Take = Schema.Struct({
  id: Schema.String,
  /** When it started, in milliseconds since 1970. */
  startedAt: Schema.Finite,
  length: Schema.Finite,
  windows: Schema.Array(TakeWindow),
  actions: Schema.Array(Action),
  steps: Schema.Array(TakeStep),
  /** Pictures Chrome sent late or not at all while the page was moving. */
  dropped: Schema.Finite,
});
export type Take = typeof Take.Type;

export const Zoom = Schema.Struct({
  window: Schema.String,
  /** The part of the window to fill the picture with. */
  box: Box,
  /** When the zoom starts and ends, in milliseconds of the take. Leave out for the whole shot. */
  from: Schema.optionalKey(Schema.Finite),
  to: Schema.optionalKey(Schema.Finite),
});
export type Zoom = typeof Zoom.Type;

/** A stretch of a take, played at its own speed. */
export const Span = Schema.Struct({
  from: Schema.Finite,
  to: Schema.Finite,
  rate: Schema.Finite,
});
export type Span = typeof Span.Type;

export const LAYOUTS = ["auto", "focus", "split"] as const;

/** One part of a recorded video. Changing one leaves every other shot's picture as it was. */
export const Shot = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  caption: Schema.String,
  narration: Schema.String,
  take: Schema.String,
  spans: Schema.Array(Span),
  layout: Schema.Literals(LAYOUTS),
  zooms: Schema.Array(Zoom),
  /** Extra time on the last picture, in milliseconds. */
  hold: Schema.Finite,
});
export type Shot = typeof Shot.Type;

export const Chapter = Schema.Struct({
  at: Schema.Finite,
  label: Schema.String,
});
export type Chapter = typeof Chapter.Type;

const EditBase = {
  title: Schema.String,
  width: Schema.Finite,
  height: Schema.Finite,
  fps: Schema.Finite,
};

export const Voice = Schema.Struct({
  model: Schema.String,
  voice: Schema.String,
  speed: Schema.Finite,
});
export type Voice = typeof Voice.Type;

/** How a video is put together. Rendering it again always gives the same video. */
export const RecordedEdit = Schema.Struct({
  ...EditBase,
  kind: Schema.Literal("recorded"),
  look: Look,
  captions: Schema.Boolean,
  voice: Schema.NullOr(Voice),
  shots: Schema.Array(Shot),
});
export type RecordedEdit = typeof RecordedEdit.Type;

export const DrawnEdit = Schema.Struct({
  ...EditBase,
  kind: Schema.Literal("drawn"),
  /** The page to draw, next to the edit. */
  page: Schema.String,
  seconds: Schema.Finite,
  chapters: Schema.Array(Chapter),
  /** When a soft click plays, in seconds. */
  sounds: Schema.Array(Schema.Finite),
  narration: Schema.Array(
    Schema.Struct({ at: Schema.Finite, text: Schema.String }),
  ),
  voice: Schema.NullOr(Voice),
  look: Look,
});
export type DrawnEdit = typeof DrawnEdit.Type;

export const Edit = Schema.Union([RecordedEdit, DrawnEdit]);
export type Edit = typeof Edit.Type;

/** A finished video in a chat. */
export const Video = Schema.Struct({
  id: Schema.String,
  version: Schema.Finite,
  title: Schema.String,
  kind: Schema.Literals(["recorded", "drawn"]),
  seconds: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  chapters: Schema.Array(Chapter),
  bytes: Schema.Finite,
  /** What changed since the version before, in a few words. */
  change: Schema.optionalKey(Schema.String),
  narrated: Schema.optionalKey(Schema.Boolean),
});
export type Video = typeof Video.Type;

/** How far into a video, or how long it is, as every player writes it. */
export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
