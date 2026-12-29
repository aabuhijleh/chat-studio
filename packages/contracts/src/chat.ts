import { Schema } from "effect";

import { Attachment } from "./files";
import { Look } from "./look";
import { Video } from "./video";

/** The folder a chat works in. Worktrees of one repository share `project`. */
export const Place = Schema.Struct({
  /** The main checkout, or the folder itself when it is not a repository. */
  project: Schema.String,
  name: Schema.String,
  /** The checkout the agent reads, runs and records. */
  worktree: Schema.String,
  /** Null when no branch is checked out. */
  branch: Schema.NullOr(Schema.String),
  main: Schema.Boolean,
});
export type Place = typeof Place.Type;

export const AgentChoice = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  /** Null when the model has no effort levels. */
  effort: Schema.NullOr(Schema.String),
});
export type AgentChoice = typeof AgentChoice.Type;

/** What a message points at, such as a moment in a video. */
export const About = Schema.Struct({
  label: Schema.String,
  video: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      version: Schema.Finite,
      at: Schema.Finite,
    }),
  ),
  action: Schema.optionalKey(Schema.String),
});
export type About = typeof About.Type;

export const Message = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  about: Schema.optionalKey(About),
  files: Schema.optionalKey(Schema.Array(Attachment)),
});
export type Message = typeof Message.Type;

const Option = Schema.Struct({ label: Schema.String, detail: Schema.String });

export const Hold = Schema.Literals(["none", "paused", "driving"]);
export type Hold = typeof Hold.Type;

/** Why a run is over. “lost” means Chat Studio itself stopped while the agent worked. */
export const RunEnd = Schema.Literals(["done", "stopped", "failed", "lost"]);
export type RunEnd = typeof RunEnd.Type;

const event = <
  const Type extends string,
  const Fields extends Schema.Struct.Fields,
>(
  type: Type,
  fields: Fields,
) => Schema.Struct({ type: Schema.Literal(type), ...fields });

/** Everything that can happen to a chat. The saved list of these is the chat. */
export const ChatEvent = Schema.Union([
  event("chat.created", {
    title: Schema.String,
    place: Schema.NullOr(Place),
    agent: AgentChoice,
  }),
  event("chat.renamed", { title: Schema.String }),
  event("chat.pinned", { pinned: Schema.Boolean }),
  event("chat.seen", {}),
  event("agent.chosen", { agent: AgentChoice }),
  event("place.changed", { place: Schema.NullOr(Place) }),
  event("message.sent", { message: Message }),
  event("message.queued", { message: Message }),
  event("message.unqueued", { id: Schema.String }),
  event("run.started", { run: Schema.String }),
  /** The provider's own way back into the conversation. Nothing else reads it. */
  event("run.resumable", { token: Schema.String }),
  event("run.ended", {
    run: Schema.String,
    reason: RunEnd,
    error: Schema.optionalKey(Schema.String),
  }),
  event("hold.changed", { hold: Hold }),
  event("plan.set", { steps: Schema.Array(Schema.String) }),
  event("step.begun", { step: Schema.Finite }),
  event("action.started", {
    id: Schema.String,
    label: Schema.String,
    why: Schema.optionalKey(Schema.String),
    detail: Schema.String,
  }),
  event("action.ended", {
    id: Schema.String,
    ok: Schema.Boolean,
    note: Schema.optionalKey(Schema.String),
    /** True when a picture of the window was kept. */
    moment: Schema.optionalKey(Schema.Boolean),
  }),
  event("text.said", { id: Schema.String, text: Schema.String }),
  event("question.asked", {
    id: Schema.String,
    text: Schema.String,
    options: Schema.Array(Option),
  }),
  event("question.answered", { id: Schema.String, answer: Schema.String }),
  event("video.made", { video: Video }),
  event("style.changed", { id: Schema.String, before: Look, after: Look }),
  event("style.undone", { id: Schema.String, undone: Schema.Boolean }),
  event("notice", {
    id: Schema.String,
    text: Schema.String,
    tone: Schema.Literals(["info", "error"]),
  }),
]);
export type ChatEvent = typeof ChatEvent.Type;

export const SavedEvent = Schema.Struct({
  seq: Schema.Finite,
  at: Schema.Finite,
  event: ChatEvent,
});
export type SavedEvent = typeof SavedEvent.Type;

export interface WorkAction {
  id: string;
  label: string;
  why?: string;
  detail: string;
  /** Null while it runs. */
  ok: boolean | null;
  note?: string;
  moment?: boolean;
}
export type WorkEntry =
  | ({ kind: "action" } & WorkAction)
  | { kind: "said"; id: string; text: string };
export interface WorkStep {
  /** Its place in the plan, or -1 before there is one. */
  step: number;
  title: string;
  entries: WorkEntry[];
}

export type Item = { id: string } & (
  | { kind: "user"; message: Message }
  | { kind: "text"; text: string }
  | {
      kind: "work";
      startedAt: number;
      endedAt: number | null;
      steps: WorkStep[];
    }
  | {
      kind: "question";
      text: string;
      options: readonly { label: string; detail: string }[];
      answer?: string;
      /** The run ended before you answered. */
      closed?: boolean;
    }
  | { kind: "video"; video: string; version: number }
  | { kind: "style"; before: Look; after: Look; undone: boolean }
  | {
      kind: "notice";
      text: string;
      tone: "info" | "error";
      /** Offers to carry on, while it is the last thing that happened. */
      resumable?: boolean;
    }
);
export type WorkItem = Extract<Item, { kind: "work" }>;

export interface ChatState {
  id: string;
  title: string;
  place: Place | null;
  agent: AgentChoice;
  /** Null before the first run. */
  resume: string | null;
  run: { id: string; startedAt: number } | null;
  hold: Hold;
  /** The question that waits for you. */
  question: string | null;
  queue: readonly Message[];
  plan: { steps: readonly string[]; at: number };
  items: Item[];
  videos: Video[];
  unseen: boolean;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  seq: number;
}

export const blankChat = (id: string): ChatState => ({
  id,
  title: "New video",
  place: null,
  agent: { provider: "", model: "", effort: null },
  resume: null,
  run: null,
  hold: "none",
  question: null,
  queue: [],
  plan: { steps: [], at: -1 },
  items: [],
  videos: [],
  unseen: false,
  pinned: false,
  createdAt: 0,
  updatedAt: 0,
  seq: 0,
});

/** Who has the turn. The whole interface follows from this one value. */
export type Turn = "working" | "paused" | "driving" | "question" | "yours";

export const turnOf = (
  chat: Pick<ChatState, "run" | "hold" | "question">,
): Turn => {
  if (!chat.run) return "yours";
  if (chat.hold === "driving") return "driving";
  if (chat.question) return "question";
  return chat.hold === "paused" ? "paused" : "working";
};

const replaceAt = <T>(list: T[], index: number, value: T): T[] => {
  const next = list.slice();
  next[index] = value;
  return next;
};

/** Finds from the end: almost every change is about something recent. */
const patchItem = <K extends Item["kind"]>(
  items: Item[],
  id: string,
  kind: K,
  change: (item: Extract<Item, { kind: K }>) => Item,
): Item[] => {
  const index = items.findLastIndex(
    (item) => item.id === id && item.kind === kind,
  );
  return index < 0
    ? items
    : replaceAt(
        items,
        index,
        change(items[index] as Extract<Item, { kind: K }>),
      );
};

const closeWork = (items: Item[], at: number): Item[] => {
  const index = items.findLastIndex(
    (item) => item.kind === "work" && item.endedAt === null,
  );
  if (index < 0) return items;
  const work = items[index] as WorkItem;
  return replaceAt(items, index, {
    ...work,
    endedAt: at,
    steps: work.steps.map((step) => ({
      ...step,
      entries: step.entries.map((entry) =>
        entry.kind === "action" && entry.ok === null
          ? { ...entry, ok: false, note: entry.note ?? "Did not finish" }
          : entry,
      ),
    })),
  });
};

/** The stretch of work that new actions join. Words said between two actions fold into the step they follow. */
function withOpenWork(
  chat: ChatState,
  id: string,
  at: number,
): { items: Item[]; index: number } {
  const index = chat.items.findLastIndex(
    (item) => item.kind === "work" && item.endedAt === null,
  );
  const after = chat.items.slice(index + 1);
  const said = after.flatMap((item): WorkEntry[] =>
    item.kind === "text"
      ? [{ kind: "said", id: item.id, text: item.text }]
      : [],
  );
  if (index >= 0 && said.length === after.length) {
    const work = chat.items[index] as WorkItem;
    const last = work.steps.at(-1)!;
    const steps = replaceAt(work.steps, work.steps.length - 1, {
      ...last,
      entries: [...last.entries, ...said],
    });
    return {
      items: [...chat.items.slice(0, index), { ...work, steps }],
      index,
    };
  }
  const work: WorkItem = {
    kind: "work",
    id: `work-${id}`,
    startedAt: at,
    endedAt: null,
    steps: [],
  };
  return {
    items: [...closeWork(chat.items, at), work],
    index: chat.items.length,
  };
}

function addEntry(
  work: WorkItem,
  plan: ChatState["plan"],
  entry: WorkEntry,
): WorkItem {
  const last = work.steps.at(-1);
  if (last?.step === plan.at) {
    return {
      ...work,
      steps: replaceAt(work.steps, work.steps.length - 1, {
        ...last,
        entries: [...last.entries, entry],
      }),
    };
  }
  const title = plan.steps[plan.at] ?? "Getting started";
  return {
    ...work,
    steps: [...work.steps, { step: plan.at, title, entries: [entry] }],
  };
}

const END_NOTICE: Record<Exclude<RunEnd, "done">, string> = {
  stopped: "You stopped the agent.",
  failed: "The agent stopped because of a problem.",
  lost: "Chat Studio closed while the agent was working. Everything up to here is saved.",
};

/** Applies one saved event. The server and every open page run this same function. */
export function evolve(
  chat: ChatState,
  { seq, at, event }: SavedEvent,
): ChatState {
  // Seeing or pinning a chat is not news, so it keeps its place in the list.
  const quiet =
    event.type === "chat.seen" ||
    event.type === "chat.pinned" ||
    event.type === "agent.chosen";
  const next: ChatState = {
    ...chat,
    seq,
    updatedAt: quiet ? chat.updatedAt : at,
  };
  switch (event.type) {
    case "chat.created":
      return {
        ...next,
        title: event.title,
        place: event.place,
        agent: event.agent,
        createdAt: at,
      };
    case "chat.renamed":
      return { ...next, title: event.title };
    case "chat.pinned":
      return { ...next, pinned: event.pinned };
    case "chat.seen":
      return { ...next, unseen: false };
    case "agent.chosen":
      // A conversation belongs to the provider that started it.
      return {
        ...next,
        agent: event.agent,
        resume:
          event.agent.provider === chat.agent.provider ? chat.resume : null,
      };
    case "place.changed":
      // The agent's memory belongs to the folder it worked in, so another folder starts a new one.
      return {
        ...next,
        place: event.place,
        resume:
          event.place?.worktree === chat.place?.worktree ? chat.resume : null,
      };
    case "message.sent":
      return {
        ...next,
        queue: chat.queue.filter(({ id }) => id !== event.message.id),
        items: [
          ...closeWork(chat.items, at),
          { id: event.message.id, kind: "user", message: event.message },
        ],
      };
    case "message.queued":
      return { ...next, queue: [...chat.queue, event.message] };
    case "message.unqueued":
      return { ...next, queue: chat.queue.filter(({ id }) => id !== event.id) };
    case "run.started":
      return {
        ...next,
        run: { id: event.run, startedAt: at },
        plan: { steps: [], at: -1 },
        unseen: false,
      };
    case "run.resumable":
      return { ...next, resume: event.token };
    case "run.ended": {
      const items = closeWork(chat.items, at).map((item) =>
        item.kind === "question" && item.id === chat.question
          ? { ...item, closed: true }
          : item,
      );
      return {
        ...next,
        run: null,
        hold: "none",
        question: null,
        unseen: event.reason !== "stopped",
        items:
          event.reason === "done"
            ? items
            : [
                ...items,
                {
                  id: `end-${event.run}`,
                  kind: "notice",
                  text: event.error
                    ? `${END_NOTICE[event.reason]} ${event.error}`
                    : END_NOTICE[event.reason],
                  tone: event.reason === "failed" ? "error" : "info",
                  resumable: true,
                },
              ],
      };
    }
    case "hold.changed":
      return { ...next, hold: event.hold };
    case "plan.set":
      return {
        ...next,
        plan: { steps: event.steps, at: event.steps.length > 0 ? 0 : -1 },
      };
    case "step.begun":
      return {
        ...next,
        plan: {
          ...chat.plan,
          at: Math.min(
            Math.max(event.step, 0),
            Math.max(chat.plan.steps.length - 1, 0),
          ),
        },
      };
    case "action.started": {
      const { items, index } = withOpenWork(chat, event.id, at);
      const { type: _, ...action } = event;
      return {
        ...next,
        items: replaceAt(
          items,
          index,
          addEntry(items[index] as WorkItem, chat.plan, {
            kind: "action",
            ...action,
            ok: null,
          }),
        ),
      };
    }
    case "action.ended": {
      const index = chat.items.findLastIndex(
        (item) =>
          item.kind === "work" &&
          item.steps.some((step) =>
            step.entries.some(({ id }) => id === event.id),
          ),
      );
      if (index < 0) return next;
      const work = chat.items[index] as WorkItem;
      const { type: _, id, ...result } = event;
      return {
        ...next,
        items: replaceAt(chat.items, index, {
          ...work,
          steps: work.steps.map((step) =>
            step.entries.some((entry) => entry.id === id)
              ? {
                  ...step,
                  entries: step.entries.map((entry) =>
                    entry.id === id && entry.kind === "action"
                      ? { ...entry, ...result }
                      : entry,
                  ),
                }
              : step,
          ),
        }),
      };
    }
    case "text.said":
      return {
        ...next,
        items: [
          ...chat.items,
          { id: event.id, kind: "text", text: event.text },
        ],
      };
    case "question.asked":
      return {
        ...next,
        question: event.id,
        unseen: true,
        items: [
          ...closeWork(chat.items, at),
          {
            id: event.id,
            kind: "question",
            text: event.text,
            options: event.options,
          },
        ],
      };
    case "question.answered":
      return {
        ...next,
        question: chat.question === event.id ? null : chat.question,
        items: patchItem(chat.items, event.id, "question", (item) => ({
          ...item,
          answer: event.answer,
        })),
      };
    case "video.made":
      return {
        ...next,
        videos: [
          ...chat.videos.filter(
            ({ id, version }) =>
              id !== event.video.id || version !== event.video.version,
          ),
          event.video,
        ],
        items: [
          ...closeWork(chat.items, at),
          {
            id: `video-${event.video.id}-${event.video.version}`,
            kind: "video",
            video: event.video.id,
            version: event.video.version,
          },
        ],
      };
    case "style.changed":
      return {
        ...next,
        items: [
          ...closeWork(chat.items, at),
          {
            id: event.id,
            kind: "style",
            before: event.before,
            after: event.after,
            undone: false,
          },
        ],
      };
    case "style.undone":
      return {
        ...next,
        items: patchItem(chat.items, event.id, "style", (item) => ({
          ...item,
          undone: event.undone,
        })),
      };
    case "notice":
      return {
        ...next,
        items: [
          ...chat.items,
          { id: event.id, kind: "notice", text: event.text, tone: event.tone },
        ],
      };
  }
}

/** What you can ask of a chat. */
export type ChatCommand =
  | {
      type: "send";
      message: Message;
      how: "steer" | "queue";
      /** False when the provider cannot take a message in the middle of its work. */
      canSteer: boolean;
      /** The id for a run, if this starts one. */
      run: string;
    }
  | { type: "sendQueued"; run: string }
  | { type: "unqueue"; id: string }
  | { type: "answer"; question: string; answer: string }
  | { type: "pause" | "resume" | "takeControl" | "handBack" | "stop" };

export type Decision =
  { ok: true; events: ChatEvent[] } | { ok: false; reason: string };

const yes = (...events: ChatEvent[]): Decision => ({ ok: true, events });
const no = (reason: string): Decision => ({ ok: false, reason });
const hold = (to: Hold): ChatEvent => ({ type: "hold.changed", hold: to });

/** Decides what a command does to a chat, and refuses the ones that make no sense right now. */
export function decide(chat: ChatState, command: ChatCommand): Decision {
  const { run } = chat;
  switch (command.type) {
    case "send": {
      const { message } = command;
      if (!message.text.trim() && !message.files?.length)
        return no("The message is empty.");
      const sent: ChatEvent = { type: "message.sent", message };
      if (!run) return yes(sent, { type: "run.started", run: command.run });
      if (chat.question && chat.hold !== "driving") {
        return yes(
          {
            type: "question.answered",
            id: chat.question,
            answer: message.text,
          },
          sent,
          ...(chat.hold === "paused" ? [hold("none")] : []),
        );
      }
      if (command.how === "queue" || !command.canSteer)
        return yes({ type: "message.queued", message });
      // A new instruction is also a reason to go on. While you drive, the agent reads it when you hand back.
      return yes(sent, ...(chat.hold === "paused" ? [hold("none")] : []));
    }
    case "sendQueued": {
      const [message] = chat.queue;
      if (run) return no("The agent is still working.");
      if (!message) return no("No message is waiting.");
      return yes(
        { type: "message.sent", message },
        { type: "run.started", run: command.run },
      );
    }
    case "unqueue":
      return chat.queue.some(({ id }) => id === command.id)
        ? yes({ type: "message.unqueued", id: command.id })
        : no("That message was already sent.");
    case "answer":
      return chat.question === command.question
        ? yes({
            type: "question.answered",
            id: command.question,
            answer: command.answer,
          })
        : no("That question is no longer open.");
    case "pause":
      if (!run) return no("The agent is not working.");
      return chat.hold === "none"
        ? yes(hold("paused"))
        : no("The agent is already waiting.");
    case "resume":
      return run && chat.hold === "paused"
        ? yes(hold("none"))
        : no("The agent is not paused.");
    case "takeControl":
      if (!run) return no("There are no windows to control yet.");
      return chat.hold === "driving"
        ? no("You already have control.")
        : yes(hold("driving"));
    case "handBack":
      return run && chat.hold === "driving"
        ? yes(hold("none"))
        : no("You do not have control.");
    case "stop":
      return run
        ? yes({ type: "run.ended", run: run.id, reason: "stopped" })
        : no("The agent is not working.");
  }
}

/** Combinations that must never happen. Tests check them after every step. */
export function illegal(chat: ChatState): string | null {
  if (!chat.run && chat.hold !== "none") return "held with no agent to hold";
  if (!chat.run && chat.question) return "a question with no agent to answer";
  if (new Set(chat.queue.map(({ id }) => id)).size !== chat.queue.length)
    return "one message waits twice";
  const sent = chat.items.flatMap((item) =>
    item.kind === "user" ? [item.id] : [],
  );
  if (new Set(sent).size !== sent.length) return "one message was sent twice";
  if (chat.queue.some(({ id }) => sent.includes(id)))
    return "a sent message still waits";
  const openWork = chat.items.filter(
    (item) => item.kind === "work" && item.endedAt === null,
  ).length;
  if (openWork > 1) return "two stretches of work at once";
  if (!chat.run && openWork > 0) return "work goes on with no agent";
  const open = chat.items.filter(
    (item) =>
      item.kind === "question" && item.answer === undefined && !item.closed,
  );
  if (open.length !== (chat.question ? 1 : 0))
    return "an open question that nobody waits for";
  return null;
}
