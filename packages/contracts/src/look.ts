import { Schema } from "effect";

export const CURSOR_SHAPES = ["kite", "arrow", "spot"] as const;
/** Shapes the agent can draw when you ask for one. */
export const DRAWN_SHAPES = ["star", "bolt", "heart", "drop"] as const;
export const CLICK_EFFECTS = ["ripple", "burst", "confetti", "press"] as const;
export const CLICK_SOUNDS = ["soft", "mouse", "pop"] as const;

const CursorShape = Schema.Literals([
  ...CURSOR_SHAPES,
  ...DRAWN_SHAPES,
  "image",
  "path",
]);
export type CursorShape = typeof CursorShape.Type;
export type ClickEffect = (typeof CLICK_EFFECTS)[number];
export type ClickSound = (typeof CLICK_SOUNDS)[number];

export const CursorStyle = Schema.Struct({
  shape: CursorShape,
  color: Schema.String,
  size: Schema.Finite,
  effect: Schema.Literals(CLICK_EFFECTS),
  /** Your own picture as a data URL, used by the “image” shape. */
  image: Schema.optionalKey(Schema.String),
  /** An outline the agent drew in a 30 by 30 box with its tip near 4,3, used by the “path” shape. */
  path: Schema.optionalKey(Schema.String),
});
export type CursorStyle = typeof CursorStyle.Type;

export const BACKDROPS = {
  studio: {
    label: "Studio",
    background: "linear-gradient(150deg,#16233f,#0a0f1c 60%)",
    text: "#ffffff",
  },
  paper: {
    label: "Paper",
    background: "linear-gradient(160deg,#f3f4f6,#d9dee7)",
    text: "#111827",
  },
  ember: {
    label: "Ember",
    background: "linear-gradient(150deg,#5a1f1a,#1a0b12 65%)",
    text: "#ffffff",
  },
  meadow: {
    label: "Meadow",
    background: "linear-gradient(150deg,#0f4a40,#07171b 65%)",
    text: "#ffffff",
  },
  black: { label: "Black", background: "#000000", text: "#ffffff" },
} as const;
export type Backdrop = keyof typeof BACKDROPS;
export const BACKDROP_IDS = Object.keys(BACKDROPS) as [Backdrop, ...Backdrop[]];

/** Everything that makes a video look and sound the way it does. */
export const Look = Schema.Struct({
  backdrop: Schema.Literals(BACKDROP_IDS),
  caption: Schema.Literals(["plain", "label"]),
  cursor: CursorStyle,
  sound: Schema.Literals(CLICK_SOUNDS),
  soundOn: Schema.Boolean,
  volume: Schema.Finite,
});
export type Look = typeof Look.Type;

export const DEFAULT_CURSOR: CursorStyle = {
  shape: "kite",
  color: "#ff5c38",
  size: 30,
  effect: "ripple",
};

export const DEFAULT_LOOK: Look = {
  backdrop: "studio",
  caption: "plain",
  cursor: DEFAULT_CURSOR,
  sound: "soft",
  soundOn: true,
  volume: 50,
};

type Preset = Pick<Look, "backdrop" | "caption" | "sound"> & {
  label: string;
  cursor: Pick<CursorStyle, "shape" | "color" | "effect">;
};

/** Ready-made looks. Each one is good as it is; every part can still be changed. */
export const PRESETS = {
  studio: {
    label: "Studio",
    backdrop: "studio",
    caption: "plain",
    sound: "soft",
    cursor: { shape: "kite", color: "#ff5c38", effect: "ripple" },
  },
  paper: {
    label: "Paper",
    backdrop: "paper",
    caption: "label",
    sound: "mouse",
    cursor: { shape: "arrow", color: "#111827", effect: "press" },
  },
  launch: {
    label: "Launch",
    backdrop: "ember",
    caption: "plain",
    sound: "pop",
    cursor: { shape: "kite", color: "#f5b301", effect: "confetti" },
  },
  focus: {
    label: "Focus",
    backdrop: "black",
    caption: "plain",
    sound: "soft",
    cursor: { shape: "spot", color: "#0fa47a", effect: "burst" },
  },
} satisfies Record<string, Preset>;
export type PresetId = keyof typeof PRESETS;
export const PRESET_IDS = Object.keys(PRESETS) as [PresetId, ...PresetId[]];

export const withPreset = (look: Look, id: PresetId): Look => {
  const { label: _, cursor, ...rest } = PRESETS[id];
  return { ...look, ...rest, cursor: { ...look.cursor, ...cursor } };
};

export const presetOf = (look: Look): PresetId | undefined =>
  PRESET_IDS.find((id) => {
    const same = withPreset(look, id);
    return (
      same.backdrop === look.backdrop &&
      same.caption === look.caption &&
      same.sound === look.sound &&
      same.cursor.shape === look.cursor.shape &&
      same.cursor.color === look.cursor.color &&
      same.cursor.effect === look.cursor.effect
    );
  });
