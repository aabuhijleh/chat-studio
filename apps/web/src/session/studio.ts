import {
  type About,
  type AgentChoice,
  type AppNotes,
  type Attachment,
  blankChat,
  type ChatGroup,
  type ChatState,
  type ChatSummary,
  evolve,
  groupChats,
  type InputOf,
  type Live,
  type LiveWindow,
  type Need,
  type Pointer,
  type Provider,
  QUIET,
  type LoginStatus,
  type SpeechModel,
  type Storage,
  type ToPage,
  turnOf,
  type UpdateStatus,
  type WorkItem,
} from "@chat-studio/contracts";
import { useSyncExternalStore } from "react";

import { createStore, createTable, useStore } from "~/lib/store";
import { receiveSettings, settings } from "~/settings";
import { notify, ui } from "~/ui";

import { admit, type LocalFile, upload } from "./attachments";
import { ApiError, call } from "./api";
import { startConnection, tell } from "./connection";
import { forgetFrames } from "./frames";

// ── Chats in the sidebar ────────────────────────────────────────────────

export const summaries = createTable<ChatSummary>();
/** False until the server has sent its list, so an empty list is not shown too early. */
export const ready = createStore(false);

export const useSummary = (id: string) =>
  useSyncExternalStore(
    (listener) => summaries.subscribe(id, listener),
    () => summaries.get(id),
  );

/** The sidebar's groups. Worked out again only when a chat moves or its row changes height, not each time one says something. */
let groups: ChatGroup[] = [];
let groupKey = "";
const orderKey = () => {
  const { groupChats: by } = settings.get();
  let key = `${by};`;
  for (const chat of summaries.all().values())
    key += `${chat.id}${chat.turn === "working" ? "w" : chat.turn === "yours" ? (chat.unseen || chat.trouble ? "u" : "d") : "y"}${chat.pinned ? "p" : ""}${by === "project" ? (chat.place?.project ?? "") : ""}${chat.turn === "working" ? "" : chat.updatedAt}${chat.progress ? "g" : ""}${chat.videos.length + chat.files + chat.queued > 0 || (chat.place && !chat.place.main) ? "f" : ""};`;
  return key;
};
export function currentGroups(): ChatGroup[] {
  const key = orderKey();
  if (key !== groupKey) {
    groupKey = key;
    groups = groupChats(
      [...summaries.all().values()],
      settings.get().groupChats,
    );
  }
  return groups;
}
export const useGroups = () =>
  useSyncExternalStore((listener) => {
    let request = 0;
    // Many chats can change in one frame. Looking once is enough.
    const soon = () => {
      request ||= requestAnimationFrame(() => {
        request = 0;
        listener();
      });
    };
    const stops = [summaries.subscribeAll(soon), settings.subscribe(soon)];
    return () => {
      cancelAnimationFrame(request);
      for (const stop of stops) stop();
    };
  }, currentGroups);

// ── The open chat ───────────────────────────────────────────────────────

interface Open {
  id: string | null;
  /** Null until its events are here. */
  chat: ChatState | null;
  gone: boolean;
  live: Live;
  windows: readonly LiveWindow[];
  /** Where the agent's pointer is, or where it goes. */
  pointer: Pointer | null;
  /** The past moment you look at instead of the live windows. */
  review: string | null;
}
const CLOSED: Open = {
  id: null,
  chat: null,
  gone: false,
  live: QUIET,
  windows: [],
  pointer: null,
  review: null,
};
export const open = createStore<Open>(CLOSED);
export const useOpen = <S>(select: (value: Open) => S) =>
  useStore(open, select);
const update = (change: Partial<Open>) =>
  open.set((value) => ({ ...value, ...change }));

let showing: "all" | "active" | "mini" | "none" = "none";
const watch = () => {
  const { id, chat } = open.get();
  tell({
    type: "watch",
    chat: id,
    after: chat?.seq ?? 0,
    windows: showing,
  });
};

/** Tells the server which windows are on screen, so it films only those. */
export function showWindows(which: typeof showing) {
  if (which === showing) return;
  showing = which;
  watch();
}

export function openChat(id: string | null) {
  if (open.get().id === id) return;
  forgetFrames();
  open.set({ ...CLOSED, id });
  watch();
  if (id) markSeen(id);
}

const markSeen = (id: string) => {
  if (summaries.get(id)?.unseen && !document.hidden)
    void call("chats.edit", { chat: id, seen: true }).catch(() => {});
};

function hear(message: ToPage) {
  switch (message.type) {
    case "hello":
      reloadIfNew(message.instance.version);
      // It may have changed while the line was closed.
      void newer.load();
      summaries.replace(message.chats.map((chat) => [chat.id, chat]));
      receiveSettings(message.settings);
      ready.set(true);
      if (open.get().id && !summaries.get(open.get().id!))
        update({ gone: true });
      return;
    case "chat":
      showSummary(message.summary);
      if (message.summary.id === open.get().id) markSeen(message.summary.id);
      return;
    case "gone":
      summaries.delete(message.chat);
      if (open.get().id === message.chat) update({ gone: true, chat: null });
      return;
    case "events": {
      const { id, chat } = open.get();
      if (id !== message.chat) return;
      const now = chat ?? blankChat(message.chat);
      // Events that came twice are skipped. A gap means some were missed, so ask again.
      const fresh = message.events.filter(({ seq }) => seq > now.seq);
      if (fresh[0] && fresh[0].seq !== now.seq + 1) return watch();
      update({ chat: fresh.reduce(evolve, now) });
      return;
    }
    case "live":
      if (open.get().id === message.chat) update({ live: message.live });
      return;
    case "windows":
      if (open.get().id === message.chat) update({ windows: message.windows });
      return;
    case "pointer":
      if (open.get().id === message.chat) update({ pointer: message.pointer });
      return;
    case "settings":
      return receiveSettings(message.settings);
    case "changed":
      if (message.what === "apps") void apps.load();
      if (message.what === "agents") void agents.load();
      if (message.what === "storage") void storage.load();
      if (message.what === "voice") void voice.load();
      if (message.what === "login") void login.load();
      if (message.what === "update") void newer.load();
  }
}

export const start = () => {
  startConnection({ hear, opened: watch });
  void agents.load();
  deliverRest();
  document.addEventListener("visibilitychange", () => {
    const { id } = open.get();
    if (!document.hidden && id) markSeen(id);
  });
};

// ── Things read when they are needed ────────────────────────────────────

/** A value from the server that is loaded once and again when it changed. */
function remote<T>(load: (refresh: boolean) => Promise<T>) {
  const store = createStore<T | null>(null);
  let wanted = false;
  let asked = 0;
  let shown = 0;
  const again = async (refresh = false): Promise<void> => {
    const mine = ++asked;
    try {
      const value = await load(refresh);
      // A slow answer never replaces a newer one. After a refresh, the newer one may be out of date too.
      if (mine < shown) return refresh ? await again() : undefined;
      shown = mine;
      store.set(value);
    } catch (error) {
      notify((error as Error).message);
    }
  };
  return {
    get: store.get,
    /** Loads again, but only if something on the page uses it. A refresh makes the server look again too. */
    load: (refresh = false) => (wanted ? again(refresh) : Promise.resolve()),
    use: () => {
      if (!wanted) {
        wanted = true;
        void again();
      }
      return useStore(store);
    },
    start: () => {
      wanted = true;
      return again();
    },
  };
}
export const agents = remote<readonly Provider[]>((refresh) =>
  call("agents.list", { refresh }),
);
export const needs = remote<readonly Need[]>(() => call("app.needs"));
export const apps = remote<readonly AppNotes[]>(() => call("apps.list"));
export const storage = remote<Storage>(() => call("storage.get"));
export const login = remote<LoginStatus>(() => call("login.status"));
export const voice = remote<{
  hasKey: boolean;
  models: readonly SpeechModel[];
  problem: string | null;
}>(() => call("voice.status"));

/** Null too when an older server does not know the question. That is not worth a message. */
export const newer = remote((refresh): Promise<UpdateStatus | null> =>
  call("app.update", { refresh }).catch(() => newer.get()),
);

// ── A new version of the server ─────────────────────────────────────────

let running: string | null = null;
let reloading: ReturnType<typeof setInterval> | undefined;
/** What a reload would lose. Words are kept, and files and marked moments are not. */
const unsaved = () =>
  Object.keys(outbox()).length > 0 ||
  [...drafts.all().values()].some(
    ({ files, about }) => files.length > 0 || about !== undefined,
  );

/** After an update this page still runs the old code. It loads again as soon as nothing gets lost. */
function reloadIfNew(version: string) {
  running ??= version;
  if (running === version || reloading) return;
  const tryIt = () => {
    if (unsaved()) return;
    clearInterval(reloading);
    location.reload();
  };
  reloading = setInterval(tryIt, 1000);
  tryIt();
}

// ── Drafts ──────────────────────────────────────────────────────────────

export interface Draft {
  text: string;
  about?: About | undefined;
  files: LocalFile[];
  /** For a new chat: what you picked instead of the defaults. */
  agent?: AgentChoice | undefined;
  worktree?: string | undefined;
  /** The id it was sent with, when nobody knows whether it arrived. Changing the words makes it a new message. */
  sentAs?: string | undefined;
}
const EMPTY: Draft = { text: "", files: [] };
const DRAFTS = "chat-studio:drafts";

const savedDrafts = (): [string, Draft][] => {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFTS) ?? "{}") as Record<
      string,
      string
    >;
    return Object.entries(saved).map(([id, text]) => [id, { ...EMPTY, text }]);
  } catch {
    return [];
  }
};
const drafts = createTable<Draft>();
drafts.replace(savedDrafts());
let saving: ReturnType<typeof setTimeout> | undefined;

export const draftOf = (id: string) => drafts.get(id) ?? EMPTY;
export const useDraft = (id: string) =>
  useSyncExternalStore(
    (listener) => drafts.subscribe(id, listener),
    () => draftOf(id),
  );
/** The words survive a reload. Files are on the server already, and only their places are lost. */
function saveDrafts() {
  clearTimeout(saving);
  try {
    localStorage.setItem(
      DRAFTS,
      JSON.stringify(
        Object.fromEntries(
          [...drafts.all()].flatMap(([key, { text }]) =>
            text.trim() ? [[key, text]] : [],
          ),
        ),
      ),
    );
  } catch {
    // Without storage, drafts last as long as the page.
  }
}
addEventListener("pagehide", saveDrafts);

export function editDraft(id: string, change: Partial<Draft>) {
  const now = draftOf(id);
  const same = change.text === undefined || change.text === now.text;
  drafts.set(id, { ...now, ...(!same && { sentAs: undefined }), ...change });
  clearTimeout(saving);
  saving = setTimeout(saveDrafts, 300);
}

export async function attach(id: string, picked: File[]) {
  if (picked.length === 0) return;
  const { files, refused } = admit(picked, draftOf(id).files.length);
  if (refused) notify(refused);
  await Promise.all(
    files.map(async (file) => {
      const local: LocalFile = {
        key: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        type: file.type,
        url: URL.createObjectURL(file),
        saved: null,
      };
      editDraft(id, { files: [...draftOf(id).files, local] });
      try {
        const saved = await upload(file);
        editDraft(id, {
          files: draftOf(id).files.map((each) =>
            each.key === local.key ? { ...each, saved } : each,
          ),
        });
      } catch (error) {
        editDraft(id, {
          files: draftOf(id).files.filter((each) => each.key !== local.key),
        });
        notify(`${file.name} was not added. ${(error as Error).message}`);
      }
    }),
  );
}

export function detach(id: string, file: LocalFile) {
  URL.revokeObjectURL(file.url);
  editDraft(id, {
    files: draftOf(id).files.filter((each) => each.key !== file.key),
  });
}

/**
 * Messages the server has not confirmed yet. They outlive the page, so a reload right after Enter loses nothing.
 * Each keeps its id, and the server takes an id once.
 */
type Outgoing =
  | { method: "chats.send"; draft: string; input: InputOf<"chats.send"> }
  | { method: "chats.create"; draft: string; input: InputOf<"chats.create"> };
const OUTBOX = "chat-studio:outbox";
const outbox = (): Record<string, Outgoing> => {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX) ?? "{}") as Record<
      string,
      Outgoing
    >;
  } catch {
    return {};
  }
};
const changeOutbox = (change: (box: Record<string, Outgoing>) => void) => {
  const box = outbox();
  change(box);
  try {
    localStorage.setItem(OUTBOX, JSON.stringify(box));
  } catch {
    // Without room to keep it, the message is only as safe as this page.
  }
};
async function deliver(id: string, message: Outgoing): Promise<string> {
  changeOutbox((box) => (box[id] = message));
  try {
    if (message.method === "chats.create")
      return (await call("chats.create", message.input)).chat;
    await call("chats.send", message.input);
    return message.input.chat;
  } finally {
    changeOutbox((box) => delete box[id]);
  }
}
/** Sends what an earlier page could not finish. */
const deliverRest = () => {
  for (const [id, message] of Object.entries(outbox()))
    void deliver(id, message).catch((error: unknown) => {
      const { text } = draftOf(message.draft);
      editDraft(message.draft, {
        text: [message.input.text, text].filter(Boolean).join("\n"),
        sentAs: text ? undefined : id,
      });
      notify((error as Error).message);
    });
};

/** Empties the box before the server answers, and puts everything back if it says no. */
async function submit(
  id: string,
  outgoing: (message: {
    id: string;
    text: string;
    about?: About;
    files?: Attachment[];
  }) => Outgoing,
): Promise<string | null> {
  const draft = draftOf(id);
  if (!draft.text.trim() && draft.files.length === 0) return null;
  if (draft.files.some(({ saved }) => saved === null)) {
    notify("Wait until your files are added.");
    return null;
  }
  const sentAs = draft.sentAs ?? crypto.randomUUID();
  drafts.set(id, EMPTY);
  editDraft(id, {});
  try {
    const files = draft.files.flatMap(({ saved }) => (saved ? [saved] : []));
    const answer = await deliver(
      sentAs,
      outgoing({
        id: sentAs,
        text: draft.text.trim(),
        ...(draft.about && { about: draft.about }),
        ...(files.length > 0 && { files }),
      }),
    );
    for (const file of draft.files) URL.revokeObjectURL(file.url);
    return answer;
  } catch (error) {
    const typed = draftOf(id);
    editDraft(id, {
      ...draft,
      text: [draft.text, typed.text].filter(Boolean).join("\n"),
      sentAs: typed.text ? undefined : sentAs,
    });
    notify((error as Error).message);
    return null;
  }
}

export const sendDraft = (
  id: string,
  how: "steer" | "queue" = settings.get().followUp,
) => {
  backToLive();
  return submit(id, (message) => ({
    method: "chats.send",
    draft: id,
    input: { chat: id, how, ...message },
  }));
};

export const startChat = async (
  draftId: string,
  extra: string,
  agent: AgentChoice | null,
) => {
  const { worktree } = draftOf(draftId);
  return submit(draftId, (message) => ({
    method: "chats.create",
    draft: draftId,
    input: {
      ...message,
      text: extra ? `${message.text}\n\n${extra}` : message.text,
      ...(agent && { agent }),
      ...(worktree && { worktree }),
    },
  }));
};

/** Opens a new chat that already points at a project. */
export function draftIn(project: string) {
  const { text } = draftOf("new");
  if (!text.includes(`@${project}`))
    editDraft("new", { text: `@${project} ${text}` });
}

// ── What you can do in a chat ───────────────────────────────────────────

const trying = (work: Promise<unknown>) =>
  work.catch((error: unknown) =>
    notify(
      error instanceof ApiError || error instanceof Error
        ? error.message
        : "That did not work.",
    ),
  );
type Doing =
  "pause" | "resume" | "stop" | "takeControl" | "handBack" | "sendQueued";
const TURN_AFTER: Partial<Record<Doing, ChatSummary["turn"]>> = {
  pause: "paused",
  resume: "working",
  takeControl: "driving",
  handBack: "working",
};
let doing: Promise<unknown> = Promise.resolve();
/** What you asked for and the server has not answered yet, with the last thing the server said about that chat. */
const asked = new Map<
  string,
  { turn: ChatSummary["turn"]; real: ChatSummary }
>();
/** The server may have sent this before it heard what you ask, so your turn stays until it answers. */
const showSummary = (summary: ChatSummary) => {
  const mine = asked.get(summary.id);
  if (mine) mine.real = summary;
  summaries.set(summary.id, mine ? { ...summary, turn: mine.turn } : summary);
};

/** Shows the new turn at once, so a quick second press means the opposite. Asks go out in the order you made them. */
export const doInChat = (chat: string, what: Doing) => {
  const before = asked.get(chat)?.real ?? summaries.get(chat);
  const turn = TURN_AFTER[what];
  const mine = before && turn && { turn, real: before };
  if (mine) {
    asked.set(chat, mine);
    summaries.set(chat, { ...before, turn });
  }
  const answered = (failed: boolean) => {
    if (!mine || asked.get(chat) !== mine) return;
    asked.delete(chat);
    if (failed || mine.real.turn !== before.turn)
      summaries.set(chat, mine.real);
  };
  const ask = doing.then(() => call("chats.do", { chat, what }));
  doing = trying(
    ask.then(
      () => answered(false),
      (error: unknown) => {
        answered(true);
        throw error;
      },
    ),
  );
};

export const togglePause = (id: string) => {
  const turn = summaries.get(id)?.turn;
  if (turn === "working" || turn === "question") doInChat(id, "pause");
  if (turn === "paused") doInChat(id, "resume");
};
export const toggleControl = (id: string) => {
  backToLive();
  doInChat(
    id,
    summaries.get(id)?.turn === "driving" ? "handBack" : "takeControl",
  );
};
export const answerQuestion = (
  chat: string,
  question: string,
  answer: string,
) => void trying(call("chats.answer", { chat, question, answer }));
export const unqueue = (chat: string, message: string) =>
  void trying(call("chats.unqueue", { chat, message }));
export const togglePin = (id: string) =>
  void trying(
    call("chats.edit", { chat: id, pinned: !summaries.get(id)?.pinned }),
  );
export const renameChat = (chat: string, title: string) =>
  void trying(call("chats.edit", { chat, title }));
export const chooseAgent = (chat: string, agent: AgentChoice) =>
  void trying(call("chats.edit", { chat, agent }));
export const choosePlace = (chat: string, worktree: string | null) =>
  void trying(call("chats.place", { chat, worktree }));
export const undoStyle = (chat: string, item: string) =>
  void trying(call("chats.undoStyle", { chat, item }));
export const forgetNote = (id: string) =>
  void trying(call("apps.forget", { id }));
export const reveal = (
  what: "storage" | "logs" | "video",
  video?: { chat: string; video: string; version: number },
) => void trying(call("os.open", { what, ...video }));

// ── Looking back ────────────────────────────────────────────────────────

/** The moments that have a picture, of the newest stretch of work with any. */
export function momentsOf(chat: ChatState | null) {
  const work = chat?.items.findLast(
    (item): item is WorkItem =>
      item.kind === "work" &&
      item.steps.some((step) =>
        step.entries.some((entry) => entry.kind === "action" && entry.moment),
      ),
  );
  return (work?.steps ?? []).flatMap((step) =>
    step.entries.flatMap((entry) =>
      entry.kind === "action" && entry.moment
        ? [{ ...entry, step: step.title }]
        : [],
    ),
  );
}
export const reviewMoment = (action: string) => {
  update({ review: action });
};
export const backToLive = () => update({ review: null });

/** Moves through what the agent has done so far. Going past the end returns to live. */
export function moveReview(by: 1 | -1) {
  const { chat, review } = open.get();
  const moments = momentsOf(chat);
  if (moments.length === 0) return;
  const at = review
    ? moments.findIndex(({ id }) => id === review)
    : moments.length;
  const next = (at < 0 ? moments.length : at) + by;
  if (next >= moments.length) backToLive();
  else reviewMoment(moments[Math.max(0, next)]!.id);
}

export const isBusy = (chat: ChatState) => turnOf(chat) !== "yours";
export const closeNotice = () =>
  ui.set((value) => ({ ...value, notice: null }));
