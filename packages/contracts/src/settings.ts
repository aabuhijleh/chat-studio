import { Schema } from "effect";

import { AgentChoice } from "./chat";
import { CursorStyle, DEFAULT_LOOK, Look } from "./look";

export const VIDEO_SIZES = {
  "1280×720": { width: 1280, height: 720 },
  "1920×1080": { width: 1920, height: 1080 },
  "1080×1920": { width: 1080, height: 1920 },
} as const;
export type VideoSize = keyof typeof VIDEO_SIZES;
const SIZE_IDS = Object.keys(VIDEO_SIZES) as [VideoSize, ...VideoSize[]];

export const Settings = Schema.Struct({
  mode: Schema.Literals(["system", "light", "dark"]),
  palette: Schema.String,
  contrast: Schema.Finite,
  glass: Schema.Finite,
  fontSize: Schema.Finite,
  chatWidth: Schema.Literals(["narrow", "comfortable", "wide"]),
  reduceMotion: Schema.Boolean,
  followUp: Schema.Literals(["steer", "queue"]),
  groupChats: Schema.Literals(["turn", "project"]),
  showReasons: Schema.Boolean,
  showFailedTries: Schema.Boolean,
  windows: Schema.Literals(["all", "follow"]),
  autoplay: Schema.Boolean,
  look: Look,
  /** Cursors the agent drew or you uploaded, kept so you can pick them again. */
  addedCursors: Schema.Array(CursorStyle),
  videoSize: Schema.Literals(SIZE_IDS),
  fps: Schema.Literals(["30", "60"]),
  captions: Schema.Boolean,
  keepLogs: Schema.Literals(["7", "30", "90"]),
  narrate: Schema.Boolean,
  voiceModel: Schema.String,
  voice: Schema.String,
  voiceSpeed: Schema.Finite,
  /** What new chats start with. Null means the first one that is ready. */
  agent: Schema.NullOr(AgentChoice),
  /** How many agents work at the same time. The others wait. */
  atOnce: Schema.Literals(["1", "2", "3", "5"]),
  hotkeys: Schema.Record(Schema.String, Schema.Unknown),
  /** The person has been through the welcome page, or skipped it. */
  welcomed: Schema.Boolean,
  /** Look for a new version once a day. */
  checkUpdates: Schema.Boolean,
  /** The version you chose “Later” for. The next one is offered again. */
  laterUpdate: Schema.String,
});
export type Settings = typeof Settings.Type;

export const DEFAULT_SETTINGS: Settings = {
  mode: "dark",
  palette: "default",
  contrast: 100,
  glass: 80,
  fontSize: 16,
  chatWidth: "comfortable",
  reduceMotion: false,
  followUp: "steer",
  groupChats: "turn",
  showReasons: true,
  showFailedTries: true,
  windows: "all",
  autoplay: false,
  look: DEFAULT_LOOK,
  addedCursors: [],
  videoSize: "1920×1080",
  fps: "60",
  captions: true,
  keepLogs: "30",
  narrate: false,
  voiceModel: "",
  voice: "",
  voiceSpeed: 100,
  agent: null,
  atOnce: "3",
  hotkeys: {},
  welcomed: false,
  checkUpdates: true,
  laterUpdate: "",
};

const fields = Settings.fields;
const readers = Object.fromEntries(
  Object.entries(fields).map(([key, field]) => [
    key,
    Schema.decodeUnknownOption(field as Schema.ConstraintDecoder<unknown>),
  ]),
);

export const isSettingKey = (key: string): key is keyof Settings =>
  key in fields;

/** Reads saved settings one by one, so a value that is no longer valid only resets itself. */
export function readSettings(saved: unknown): Settings {
  const from = (saved ?? {}) as Record<string, unknown>;
  const kept: Record<string, unknown> = {};
  for (const [key, read] of Object.entries(readers)) {
    const value = read(from[key]);
    if (value._tag === "Some") kept[key] = value.value;
  }
  return { ...DEFAULT_SETTINGS, ...kept };
}
