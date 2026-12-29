import { describe, expect, test } from "bun:test";

import {
  blankChat,
  type ChatCommand,
  type ChatEvent,
  type ChatState,
  decide,
  evolve,
  illegal,
  turnOf,
} from "./chat";
import { DEFAULT_LOOK } from "./look";
import { seeded } from "./random";
import { describeTurn, groupChats, summarize } from "./summary";
import { linkMentions, mentionAt, mentionsIn, shortenMentions } from "./paths";
import { DEFAULT_SETTINGS, readSettings } from "./settings";

const start = (): ChatState =>
  apply(blankChat("c"), {
    type: "chat.created",
    title: "A video",
    place: null,
    agent: { provider: "p", model: "m", effort: null },
  });
const apply = (chat: ChatState, ...events: ChatEvent[]) =>
  events.reduce(
    (now, event) =>
      evolve(now, { seq: now.seq + 1, at: (now.seq + 1) * 1000, event }),
    chat,
  );
const ask = (chat: ChatState, command: ChatCommand) => {
  const decision = decide(chat, command);
  return decision.ok ? apply(chat, ...decision.events) : chat;
};
const send = (
  id: string,
  how: "steer" | "queue" = "steer",
  canSteer = true,
): ChatCommand => ({
  type: "send",
  message: { id, text: `message ${id}` },
  how,
  canSteer,
  run: `run-${id}`,
});

describe("any order of events", () => {
  test("never reaches a combination that makes no sense", () => {
    for (let seed = 0; seed < 1500; seed++) {
      const random = seeded(seed);
      let chat = start();
      let ids = 0;
      const steps: string[] = [];
      for (let step = 0; step < 60; step++) {
        const id = `${++ids}`;
        const open = chat.question ?? "none";
        const commands: ChatCommand[] = [
          send(id, random.pick(["steer", "queue"]), random.chance(0.8)),
          { type: "sendQueued", run: `run-${id}` },
          { type: "unqueue", id: chat.queue[0]?.id ?? "none" },
          { type: "answer", question: open, answer: "yes" },
          ...(
            ["pause", "resume", "takeControl", "handBack", "stop"] as const
          ).map((type) => ({ type })),
        ];
        // What the agent does while it runs. A held agent can still finish the tool it was in.
        const working: ChatEvent[] = [
          { type: "plan.set", steps: ["One", "Two"] },
          { type: "step.begun", step: random.pick([0, 1, 7]) },
          { type: "action.started", id: `a${id}`, label: "Click", detail: "" },
          { type: "action.ended", id: `a${ids - 1}`, ok: random.chance(0.8) },
          { type: "text.said", id: `t${id}`, text: "Hello" },
          ...(chat.question
            ? []
            : [
                {
                  type: "question.asked",
                  id: `q${id}`,
                  text: "Which?",
                  options: [],
                } as const,
              ]),
          {
            type: "video.made",
            video: {
              id: "v",
              version: ids,
              title: "V",
              kind: "drawn",
              seconds: 1,
              width: 1,
              height: 1,
              chapters: [],
              bytes: 1,
            },
          },
          {
            type: "style.changed",
            id: `s${id}`,
            before: DEFAULT_LOOK,
            after: DEFAULT_LOOK,
          },
          {
            type: "run.ended",
            run: chat.run?.id ?? "",
            reason: random.pick(["done", "failed", "lost"]),
          },
        ];
        if (chat.run && random.chance(0.5)) {
          const event = random.pick(working);
          steps.push(event.type);
          chat = apply(chat, event);
        } else {
          const command = random.pick(commands);
          steps.push(command.type);
          chat = ask(chat, command);
        }
        const wrong = illegal(chat);
        if (wrong)
          throw new Error(`seed ${seed}: ${wrong} after ${steps.join(" → ")}`);
        // The sidebar must be able to describe every state.
        expect(describeTurn(summarize(chat)).title).toBeTruthy();
      }
    }
  });

  test("replaying the saved events gives the same chat", () => {
    let chat = ask(start(), send("1"));
    chat = apply(chat, {
      type: "action.started",
      id: "a",
      label: "Click",
      detail: "",
    });
    chat = ask(chat, send("2", "queue"));
    const log = [
      {
        type: "chat.created",
        title: "A video",
        place: null,
        agent: { provider: "p", model: "m", effort: null },
      },
      { type: "message.sent", message: { id: "1", text: "message 1" } },
      { type: "run.started", run: "run-1" },
      { type: "action.started", id: "a", label: "Click", detail: "" },
      { type: "message.queued", message: { id: "2", text: "message 2" } },
    ] satisfies ChatEvent[];
    expect(apply(blankChat("c"), ...log)).toEqual(chat);
  });
});

describe("a message", () => {
  test("starts the agent, then steers it, or waits its turn", () => {
    let chat = ask(start(), send("1"));
    expect(turnOf(chat)).toBe("working");
    chat = ask(chat, send("2"));
    expect(chat.items.filter((item) => item.kind === "user")).toHaveLength(2);
    chat = ask(chat, send("3", "queue"));
    expect(chat.queue.map(({ id }) => id)).toEqual(["3"]);
    chat = apply(chat, { type: "run.ended", run: "run-1", reason: "done" });
    chat = ask(chat, { type: "sendQueued", run: "run-3" });
    expect(chat.queue).toHaveLength(0);
    expect(turnOf(chat)).toBe("working");
  });

  test("waits when the provider cannot be steered", () => {
    const chat = ask(ask(start(), send("1")), send("2", "steer", false));
    expect(chat.queue.map(({ id }) => id)).toEqual(["2"]);
  });

  test("answers an open question and lets a paused agent go on", () => {
    let chat = ask(start(), send("1"));
    chat = apply(chat, {
      type: "question.asked",
      id: "q",
      text: "Which?",
      options: [],
    });
    expect(turnOf(chat)).toBe("question");
    chat = ask(ask(chat, { type: "pause" }), send("2"));
    expect(chat.items.find((item) => item.id === "q")).toMatchObject({
      answer: "message 2",
    });
    expect(turnOf(chat)).toBe("working");
  });
});

describe("work", () => {
  test("words between two actions fold into it, and the last words stay in the chat", () => {
    let chat = ask(start(), send("1"));
    chat = apply(
      chat,
      { type: "plan.set", steps: ["Look", "Record"] },
      { type: "action.started", id: "a", label: "Open", detail: "" },
      { type: "action.ended", id: "a", ok: true },
      { type: "text.said", id: "t1", text: "Found it" },
      { type: "step.begun", step: 1 },
      { type: "action.started", id: "b", label: "Record", detail: "" },
      { type: "action.ended", id: "b", ok: false, note: "No" },
      { type: "text.said", id: "t2", text: "Done" },
      { type: "run.ended", run: "run-1", reason: "done" },
    );
    expect(chat.items.map((item) => item.kind)).toEqual([
      "user",
      "work",
      "text",
    ]);
    const work = chat.items[1];
    expect(
      work?.kind === "work" &&
        work.steps.map((step) => [step.title, step.entries.length]),
    ).toEqual([
      ["Look", 2],
      ["Record", 1],
    ]);
    expect(summarize(chat).wrongTurns).toBe(1);
  });

  test("several versions of one video are still one video", () => {
    const made = (id: string, version: number) => ({
      type: "video.made" as const,
      video: {
        id,
        version,
        title: id,
        kind: "recorded" as const,
        seconds: 5,
        width: 1,
        height: 1,
        chapters: [],
        bytes: 1,
      },
    });
    let chat = apply(
      ask(start(), send("1")),
      made("a", 1),
      made("a", 2),
      made("b", 1),
    );
    expect(summarize(chat)).toMatchObject({
      fresh: 2,
      videos: [{ version: 2 }, { version: 1 }],
    });
    chat = apply(chat, { type: "run.ended", run: "run-1", reason: "done" });
    chat = apply(ask(chat, send("2")), made("a", 3));
    expect(summarize(chat).fresh).toBe(1);
  });

  test("a run that was cut off says so, and offers to carry on", () => {
    let chat = ask(start(), send("1"));
    chat = apply(
      chat,
      { type: "action.started", id: "a", label: "Open", detail: "" },
      { type: "run.ended", run: "run-1", reason: "lost" },
    );
    expect(chat.items.at(-1)).toMatchObject({
      kind: "notice",
      resumable: true,
    });
    expect(describeTurn(summarize(chat)).title).toBe("The agent stopped");
  });
});

describe("the sidebar", () => {
  test("groups by turn, with pinned chats first", () => {
    const one = summarize(ask(start(), send("1")));
    const groups = groupChats(
      [
        one,
        { ...one, id: "d", turn: "yours", unseen: false },
        { ...one, id: "e", pinned: true },
      ],
      "turn",
    );
    expect(groups.map(({ title, chats }) => [title, chats.length])).toEqual([
      ["Pinned", 1],
      ["Agent working", 1],
      ["Done", 1],
    ]);
  });
});

describe("paths", () => {
  test("finds the word being typed", () => {
    expect(mentionAt("see @~/co", 9)).toEqual({ from: 4, query: "~/co" });
    expect(mentionAt("mail a@b", 8)).toBeNull();
  });
  test("reads paths, shortens them, and leaves code alone", () => {
    const text = "Look at @~/code/app, then `@~/not/this`";
    expect(mentionsIn(text)[0]).toBe("~/code/app");
    expect(shortenMentions(text)).toStartWith("Look at app,");
    expect(linkMentions(text)).toContain("`@~/not/this`");
  });
});

describe("settings", () => {
  test("one broken value resets itself and keeps the rest", () => {
    const read = readSettings({
      fontSize: "huge",
      captions: false,
      removed: 1,
    });
    expect(read.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(read.captions).toBe(false);
    expect(read).not.toHaveProperty("removed");
  });
});
