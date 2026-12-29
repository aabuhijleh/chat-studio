import { Schema } from "effect";

import { About, AgentChoice, ChatEvent, Place, SavedEvent } from "./chat";
import { Attachment } from "./files";
import { Settings } from "./settings";
import { ChatSummary } from "./summary";
import { UpdateStatus } from "./updates";
import { Video } from "./video";

const { String: Text, Finite, Boolean: Flag, NullOr, Struct } = Schema;
const list = <S extends Schema.Constraint>(item: S) => Schema.Array(item);
const Nothing = Struct({});
const Chat = { chat: Text };

export const Model = Struct({
  id: Text,
  name: Text,
  detail: Text,
  /** Empty when the model has no effort levels. */
  efforts: list(Text),
});
export type Model = typeof Model.Type;

/** “broken” is installed, but does not answer as it should. */
export const ProviderState = Schema.Literals([
  "ready",
  "missing",
  "signedOut",
  "broken",
]);
export type ProviderState = typeof ProviderState.Type;

/** Where an install or a sign-in is. There is at most one for each agent. */
export const SetupStep = Schema.Union([
  /** The last line the installer said. */
  Struct({ at: Schema.Literal("installing"), said: Text }),
  Struct({ at: Schema.Literal("starting") }),
  /** Waits for the person to sign in on this page. Some pages then show a code to paste here. */
  Struct({ at: Schema.Literal("browser"), url: Text, takesCode: Flag }),
  Struct({ at: Schema.Literal("checking") }),
  Struct({
    at: Schema.Literal("failed"),
    during: Schema.Literals(["install", "signIn"]),
    problem: Text,
  }),
]);
export type SetupStep = typeof SetupStep.Type;

export const Provider = Struct({
  id: Text,
  name: Text,
  state: ProviderState,
  /** Why it is not ready, and what to do about it. */
  problem: NullOr(Text),
  /** The command that installs it, shown before it runs. */
  installs: Text,
  setup: NullOr(SetupStep),
  canSteer: Flag,
  models: list(Model),
});
export type Provider = typeof Provider.Type;

/** A program that Chat Studio needs beside an agent. */
export const Need = Struct({
  id: Schema.Literals(["chrome", "ffmpeg"]),
  name: Text,
  found: Flag,
  /** How to get it on this computer. */
  help: Text,
});
export type Need = typeof Need.Type;

export const Worktree = Struct({
  path: Text,
  branch: NullOr(Text),
  main: Flag,
  /** The short commit, shown when no branch is checked out. */
  commit: Text,
  /** Git knows it, but its folder is gone. */
  missing: Flag,
  locked: Flag,
});
export type Worktree = typeof Worktree.Type;

export const Project = Struct({
  path: Text,
  name: Text,
  worktrees: list(Worktree),
});
export type Project = typeof Project.Type;

export const PathEntry = Struct({ path: Text, folder: Flag });
export type PathEntry = typeof PathEntry.Type;

export const AppNotes = Struct({
  project: Text,
  name: Text,
  notes: list(Struct({ id: Text, text: Text, at: Finite })),
});
export type AppNotes = typeof AppNotes.Type;

export const Process = Struct({
  pid: Finite,
  role: Text,
  name: Text,
  chat: NullOr(Text),
  cpu: Finite,
  bytes: Finite,
});
export type Process = typeof Process.Type;

export const Instance = Struct({
  name: Text,
  /** The checkout it runs from. */
  checkout: Text,
  data: Text,
  url: Text,
  /** The same place by port, which works without any helper. */
  local: Text,
  pid: Finite,
  startedAt: Finite,
  version: Text,
});
export type Instance = typeof Instance.Type;

export const InstanceStatus = Struct({
  ...Instance.fields,
  running: Flag,
  working: Finite,
  processes: list(Process),
});
export type InstanceStatus = typeof InstanceStatus.Type;

export const Storage = Struct({
  folder: Text,
  isDefault: Flag,
  videos: Struct({ count: Finite, bytes: Finite }),
  footage: Finite,
  other: Finite,
  free: Finite,
  move: NullOr(
    Struct({
      to: Text,
      done: Finite,
      total: Finite,
      state: Schema.Literals(["moving", "failed", "finished"]),
      problem: NullOr(Text),
    }),
  ),
});
export type Storage = typeof Storage.Type;

export const VideoFile = Struct({
  ...Video.fields,
  chat: Text,
  chatTitle: Text,
  /** The project it shows. Null when it was drawn from scratch. */
  project: NullOr(Text),
  /** Whether this is the newest version of this video. */
  newest: Flag,
  file: Text,
  edit: Text,
  /** The folders with the raw footage it was cut from. */
  footage: list(Text),
  madeAt: Finite,
});
export type VideoFile = typeof VideoFile.Type;

export const LogEntry = Struct({
  at: Text,
  level: Schema.Literals(["debug", "info", "warn", "error"]),
  message: Text,
  chat: Schema.optionalKey(Text),
  data: Schema.optionalKey(Schema.Record(Text, Schema.Unknown)),
});
export type LogEntry = typeof LogEntry.Type;

export const SpeechModel = Struct({ id: Text, name: Text, voices: list(Text) });
export type SpeechModel = typeof SpeechModel.Type;

const method = <I extends Schema.Constraint, O extends Schema.Constraint>(
  access: "read" | "write",
  summary: string,
  input: I,
  output: O,
) => ({ access, summary, input, output });

const NewMessage = {
  /** Made by whoever sends it. The same id twice is the same message, so asking again is safe. A new chat gets this id too. */
  id: Schema.optionalKey(Text.check(Schema.isUUID())),
  text: Text,
  about: Schema.optionalKey(About),
  files: Schema.optionalKey(list(Attachment)),
};

/** Every request the server answers. The web app, the CLI and the tests share this one list. */
/** Whether Chat Studio starts when you sign in to the computer, and why it cannot. */
export const LoginStatus = Struct({ on: Flag, problem: NullOr(Text) });
export type LoginStatus = typeof LoginStatus.Type;

export const API = {
  "app.status": method(
    "read",
    "This instance and what it uses",
    Nothing,
    InstanceStatus,
  ),
  "app.instances": method(
    "read",
    "Every known instance",
    Nothing,
    list(InstanceStatus),
  ),
  "app.update": method(
    "read",
    "Whether there is a newer version, and what is new in it",
    Struct({ refresh: Schema.optionalKey(Flag) }),
    UpdateStatus,
  ),
  "app.stop": method("write", "Stop this instance", Nothing, Nothing),
  "app.log": method(
    "read",
    "Recent log lines, oldest first",
    Struct({
      chat: Schema.optionalKey(Text),
      level: Schema.optionalKey(LogEntry.fields.level),
      limit: Schema.optionalKey(Finite),
      after: Schema.optionalKey(Text),
    }),
    list(LogEntry),
  ),
  "agents.list": method(
    "read",
    "Agents and their models",
    Struct({ refresh: Schema.optionalKey(Flag) }),
    list(Provider),
  ),
  "agents.install": method(
    "write",
    "Install an agent with its own installer",
    Struct({ id: Text }),
    Nothing,
  ),
  "agents.signIn": method(
    "write",
    "Start signing in to an agent",
    Struct({ id: Text }),
    Nothing,
  ),
  "agents.code": method(
    "write",
    "Finish a sign-in with the code its page shows",
    Struct({ id: Text, code: Text }),
    Nothing,
  ),
  "agents.cancel": method(
    "write",
    "Stop an install or a sign-in",
    Struct({ id: Text }),
    Nothing,
  ),
  "app.needs": method(
    "read",
    "Programs Chat Studio needs beside an agent",
    Nothing,
    list(Need),
  ),
  "chats.list": method(
    "read",
    "Chats, newest first",
    Struct({
      query: Schema.optionalKey(Text),
      project: Schema.optionalKey(Text),
      limit: Schema.optionalKey(Finite),
    }),
    list(ChatSummary),
  ),
  "chats.log": method(
    "read",
    "A chat's saved events",
    Struct({ ...Chat, after: Schema.optionalKey(Finite) }),
    list(SavedEvent),
  ),
  "chats.create": method(
    "write",
    "Start a chat",
    Struct({
      ...NewMessage,
      agent: Schema.optionalKey(AgentChoice),
      worktree: Schema.optionalKey(Text),
    }),
    Struct(Chat),
  ),
  "chats.send": method(
    "write",
    "Send a message to a chat",
    Struct({
      ...Chat,
      ...NewMessage,
      how: Schema.optionalKey(Schema.Literals(["steer", "queue"])),
    }),
    Nothing,
  ),
  "chats.do": method(
    "write",
    "Pause, resume, stop, take control, hand back or send what waits",
    Struct({
      ...Chat,
      what: Schema.Literals([
        "pause",
        "resume",
        "stop",
        "takeControl",
        "handBack",
        "sendQueued",
      ]),
    }),
    Nothing,
  ),
  "chats.answer": method(
    "write",
    "Answer the agent's question",
    Struct({ ...Chat, question: Text, answer: Text }),
    Nothing,
  ),
  "chats.unqueue": method(
    "write",
    "Take back a waiting message",
    Struct({ ...Chat, message: Text }),
    Nothing,
  ),
  "chats.edit": method(
    "write",
    "Rename, pin, mark as seen, or change its agent",
    Struct({
      ...Chat,
      title: Schema.optionalKey(Text),
      pinned: Schema.optionalKey(Flag),
      seen: Schema.optionalKey(Flag),
      agent: Schema.optionalKey(AgentChoice),
    }),
    Nothing,
  ),
  "chats.place": method(
    "write",
    "Move a chat to another worktree",
    Struct({ ...Chat, worktree: NullOr(Text) }),
    NullOr(Place),
  ),
  "chats.undoStyle": method(
    "write",
    "Undo or redo a style change",
    Struct({ ...Chat, item: Text }),
    Nothing,
  ),
  "chats.size": method(
    "read",
    "What deleting a chat would remove",
    Struct(Chat),
    Struct({
      videos: Finite,
      /** Of all videos together. */
      versions: Finite,
      videoBytes: Finite,
      footageBytes: Finite,
      bytes: Finite,
      working: Flag,
    }),
  ),
  "chats.delete": method(
    "write",
    "Delete a chat and its files",
    Struct(Chat),
    Struct({ bytes: Finite }),
  ),
  "videos.list": method(
    "read",
    "Finished videos and their footage",
    Struct({ chat: Schema.optionalKey(Text) }),
    list(VideoFile),
  ),
  "settings.get": method("read", "All settings", Nothing, Settings),
  "settings.set": method(
    "write",
    "Change settings",
    Struct({ change: Schema.Record(Text, Schema.Unknown) }),
    Settings,
  ),
  "apps.list": method("read", "Notes on each app", Nothing, list(AppNotes)),
  "apps.forget": method(
    "write",
    "Remove a note",
    Struct({ id: Text }),
    Nothing,
  ),
  "projects.find": method(
    "read",
    "The project a path belongs to",
    Struct({ path: Text }),
    NullOr(Project),
  ),
  "paths.find": method(
    "read",
    "Files and folders that match",
    Struct({ query: Text }),
    list(PathEntry),
  ),
  "storage.get": method(
    "read",
    "Where files are kept and how much space they use",
    Nothing,
    Storage,
  ),
  "storage.move": method(
    "write",
    "Use another folder, and move what is there",
    Struct({ to: Text, bring: Flag }),
    Nothing,
  ),
  "os.open": method(
    "write",
    "Show a folder or file on this computer",
    Struct({
      what: Schema.Literals(["storage", "logs", "video"]),
      chat: Schema.optionalKey(Text),
      video: Schema.optionalKey(Text),
      version: Schema.optionalKey(Finite),
    }),
    Nothing,
  ),
  "os.chooseFolder": method(
    "write",
    "Ask for a folder with the system dialog",
    Nothing,
    Struct({ path: NullOr(Text) }),
  ),
  "login.status": method(
    "read",
    "Whether it starts when you sign in to the computer",
    Nothing,
    LoginStatus,
  ),
  "login.set": method(
    "write",
    "Start when you sign in to the computer, or not",
    Struct({ on: Flag }),
    Nothing,
  ),
  "voice.status": method(
    "read",
    "Whether narration can work",
    Nothing,
    Struct({ hasKey: Flag, models: list(SpeechModel), problem: NullOr(Text) }),
  ),
  "voice.setKey": method(
    "write",
    "Save or remove the OpenRouter key",
    Struct({ key: NullOr(Text) }),
    Nothing,
  ),
} as const;

export type Method = keyof typeof API;
export type InputOf<M extends Method> = (typeof API)[M]["input"]["Type"];
export type OutputOf<M extends Method> = (typeof API)[M]["output"]["Type"];

/** Something the server understood and will not do, in words a person can act on. */
export const Problem = Struct({
  code: Schema.Literals(["invalid", "missing", "refused", "failed"]),
  message: Text,
});
export type Problem = typeof Problem.Type;

export const Live = Struct({
  /** Words the agent is still writing. */
  text: Text,
  /** What is being drawn or recorded, and how far it is from 0 to 1. */
  job: NullOr(Struct({ label: Text, share: Finite })),
  /** Waits for another agent to finish first. */
  waiting: Flag,
});
export type Live = typeof Live.Type;
export const QUIET: Live = { text: "", job: null, waiting: false };

export const LiveWindow = Struct({
  id: Text,
  title: Text,
  url: Text,
  opener: NullOr(Text),
  width: Finite,
  height: Finite,
  active: Flag,
});
export type LiveWindow = typeof LiveWindow.Type;

export const Pointer = Struct({
  window: Text,
  x: Finite,
  y: Finite,
  /** How long it takes to get there, in milliseconds. */
  travel: Finite,
  click: Flag,
  id: Finite,
});
export type Pointer = typeof Pointer.Type;

/** What an open page tells the server. */
export const FromPage = Schema.Union([
  /** The open chat, the last event the page has, and which of its windows are on screen. */
  Struct({
    type: Schema.Literal("watch"),
    chat: NullOr(Text),
    after: Finite,
    /** “mini” is the small picture in the corner. */
    windows: Schema.Literals(["all", "active", "mini", "none"]),
  }),
  /** The page drew a frame of this window and can take the next one. */
  Struct({ type: Schema.Literal("drawn"), window: Text }),
  Struct({
    type: Schema.Literal("pointer"),
    window: Text,
    kind: Schema.Literals(["move", "down", "up"]),
    x: Finite,
    y: Finite,
    button: Schema.Literals(["left", "middle", "right"]),
    clicks: Finite,
  }),
  Struct({
    type: Schema.Literal("wheel"),
    window: Text,
    x: Finite,
    y: Finite,
    dx: Finite,
    dy: Finite,
  }),
  Struct({
    type: Schema.Literal("key"),
    window: Text,
    kind: Schema.Literals(["down", "up"]),
    key: Text,
    code: Text,
    modifiers: Finite,
  }),
  Struct({ type: Schema.Literal("text"), window: Text, text: Text }),
]);
export type FromPage = typeof FromPage.Type;

/** What the server tells an open page. Window pictures come as binary messages. */
export type ToPage =
  | {
      type: "hello";
      instance: Instance;
      chats: readonly ChatSummary[];
      settings: Settings;
    }
  | { type: "chat"; summary: ChatSummary }
  | { type: "gone"; chat: string }
  | {
      type: "events";
      chat: string;
      from: number;
      events: readonly SavedEvent[];
    }
  | { type: "live"; chat: string; live: Live }
  | { type: "windows"; chat: string; windows: readonly LiveWindow[] }
  | { type: "pointer"; chat: string; pointer: Pointer }
  | { type: "settings"; settings: Settings }
  | {
      type: "changed";
      what: "apps" | "agents" | "storage" | "voice" | "login" | "update";
    };

export const encodeEvent = Schema.encodeUnknownSync(ChatEvent);
