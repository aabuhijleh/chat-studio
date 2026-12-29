import { Schema } from "effect";

import { type ChatState, Place, turnOf, type WorkItem } from "./chat";
import { nameOf } from "./paths";

const MadeVideo = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  version: Schema.Finite,
  seconds: Schema.Finite,
});
export type MadeVideo = typeof MadeVideo.Type;

/** What a chat holds, for anywhere it is listed without being open. */
export const ChatSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  turn: Schema.Literals(["working", "paused", "driving", "question", "yours"]),
  place: Schema.NullOr(Place),
  pinned: Schema.Boolean,
  unseen: Schema.Boolean,
  updatedAt: Schema.Finite,
  createdAt: Schema.Finite,
  /** When the current stretch of work began. */
  since: Schema.NullOr(Schema.Finite),
  /** What the agent does right now. */
  now: Schema.NullOr(Schema.String),
  progress: Schema.NullOr(
    Schema.Struct({ step: Schema.Finite, steps: Schema.Finite }),
  ),
  /** The newest version of each video, oldest video first. */
  videos: Schema.Array(MadeVideo),
  /** Videos made since your last message. */
  fresh: Schema.Finite,
  files: Schema.Finite,
  queued: Schema.Finite,
  secondsWorked: Schema.Finite,
  wrongTurns: Schema.Finite,
  /** How the last run ended, when it did not end well. */
  trouble: Schema.NullOr(Schema.String),
});
export type ChatSummary = typeof ChatSummary.Type;

const actionsOf = (work: WorkItem) =>
  work.steps.flatMap((step) =>
    step.entries.flatMap((entry) => (entry.kind === "action" ? [entry] : [])),
  );

export function summarize(chat: ChatState): ChatSummary {
  const videos = new Map<string, MadeVideo>();
  for (const { id, title, version, seconds } of chat.videos) {
    const known = videos.get(id);
    if (!known || known.version < version)
      videos.set(id, { id, title, version, seconds });
  }
  let files = 0;
  /** The videos made since your last message. Several versions of one are still one video. */
  const fresh = new Set<string>();
  let worked = 0;
  let wrongTurns = 0;
  for (const item of chat.items) {
    if (item.kind === "user") {
      files += item.message.files?.length ?? 0;
      fresh.clear();
    }
    if (item.kind === "video") fresh.add(item.video);
    if (item.kind === "work") {
      worked += (item.endedAt ?? item.startedAt) - item.startedAt;
      wrongTurns += actionsOf(item).filter(({ ok }) => ok === false).length;
    }
  }
  const turn = turnOf(chat);
  const last = chat.items.at(-1);
  const open = chat.items.findLast(
    (item): item is WorkItem => item.kind === "work" && item.endedAt === null,
  );
  const { steps, at } = chat.plan;
  return {
    id: chat.id,
    title: chat.title,
    turn,
    place: chat.place,
    pinned: chat.pinned,
    unseen: chat.unseen,
    updatedAt: chat.updatedAt,
    createdAt: chat.createdAt,
    since: open?.startedAt ?? null,
    now: chat.run
      ? ((open && actionsOf(open).at(-1)?.label) ?? steps[at] ?? "Thinking")
      : null,
    progress:
      chat.run && steps.length > 0
        ? { step: at + 1, steps: steps.length }
        : null,
    videos: [...videos.values()],
    fresh: fresh.size,
    files,
    queued: chat.queue.length,
    secondsWorked: Math.round(worked / 1000),
    wrongTurns,
    trouble:
      !chat.run && last?.kind === "notice" && last.resumable ? last.text : null,
  };
}

export interface TurnView {
  /** Where the chat sits in the sidebar. */
  group: "yours" | "working" | "done";
  tone: "working" | "needs-you" | "ready" | "quiet";
  title: string;
  detail: string;
  placeholder: string;
}

/** One sentence on whose turn it is and what happens next. Sidebar, chat, palette and CLI all show this. */
export function describeTurn(chat: ChatSummary): TurnView {
  switch (chat.turn) {
    case "working":
      return {
        group: "working",
        tone: "working",
        title: chat.now ?? "Working",
        detail: chat.progress
          ? `Step ${chat.progress.step} of ${chat.progress.steps}`
          : "",
        placeholder: "Correct or add something. The agent keeps working.",
      };
    case "paused":
      return {
        group: "yours",
        tone: "needs-you",
        title: "Paused",
        detail: "Nothing moves until you resume or send a message",
        placeholder: "Send a message to resume with new instructions",
      };
    case "driving":
      return {
        group: "yours",
        tone: "needs-you",
        title: "You have control",
        detail:
          "Use the windows yourself. The agent watches, then carries on from there",
        placeholder: "Tell the agent what you are showing it",
      };
    case "question":
      return {
        group: "yours",
        tone: "needs-you",
        title: "The agent has a question",
        detail: "Pick an answer and it carries on",
        placeholder: "Or answer in your own words",
      };
    case "yours": {
      const base = {
        group: chat.unseen ? ("yours" as const) : ("done" as const),
        tone: chat.unseen ? ("ready" as const) : ("quiet" as const),
      };
      if (chat.trouble)
        return {
          group: "yours",
          tone: "needs-you",
          title: "The agent stopped",
          detail: "Everything up to here is saved",
          placeholder: "Reply to carry on",
        };
      if (chat.fresh > 0)
        return {
          ...base,
          title:
            chat.fresh === 1
              ? "Your video is ready"
              : `Your ${chat.fresh} videos are ready`,
          detail: "Reply to change anything, or ask for another video",
          placeholder:
            chat.fresh === 1
              ? "What should change?"
              : "What should change, and in which video?",
        };
      return {
        ...base,
        title: "The agent answered",
        detail: "Reply to carry on",
        placeholder: "Reply to the agent",
      };
    }
  }
}

export type GroupBy = "turn" | "project";

export interface ChatGroup {
  id: string;
  title: string;
  /** Set when the group is a project folder. */
  path?: string;
  chats: ChatSummary[];
}

const TURNS = [
  ["yours", "Your turn"],
  ["working", "Agent working"],
  ["done", "Done"],
] as const;

/** The sidebar's groups in the order you see them. Moving between chats by key follows it too. */
export function groupChats(
  chats: readonly ChatSummary[],
  by: GroupBy,
): ChatGroup[] {
  const pinned = chats.filter((chat) => chat.pinned);
  const rest = chats
    .filter((chat) => !chat.pinned)
    .sort((one, other) => other.updatedAt - one.updatedAt);
  const groups: ChatGroup[] =
    by === "turn"
      ? TURNS.map(([id, title]) => ({
          id,
          title,
          chats: rest.filter((chat) => describeTurn(chat).group === id),
        }))
      : [...Map.groupBy(rest, (chat) => chat.place?.project ?? null)]
          .sort(
            ([one], [other]) => Number(one === null) - Number(other === null),
          )
          .map(([path, own]) => ({
            id: path ?? "none",
            title: path ? (own[0]?.place?.name ?? nameOf(path)) : "No project",
            ...(path && { path }),
            chats: own,
          }));
  return [{ id: "pinned", title: "Pinned", chats: pinned }, ...groups].filter(
    (group) => group.chats.length > 0,
  );
}

/** “now”, “12m”, “3h”, “2d”: short enough to sit at the end of a row. */
export function ago(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}

export const lasted = (seconds: number) =>
  seconds < 60
    ? `${Math.round(seconds)}s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m ${Math.round(seconds) % 60}s`
      : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
