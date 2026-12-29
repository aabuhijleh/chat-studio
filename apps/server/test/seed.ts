import { blankChat, type ChatEvent } from "@chat-studio/contracts";

import { Store } from "../src/store";

export const LONG = "00000000-0000-4000-8000-000000000000";
const TOPICS = [
  "Export a report",
  "Invite a teammate",
  "Tag the first numbers",
  "Change the theme",
  "Search by name",
  "Send every invoice",
  "Publish the results",
];
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Fills a data folder with 5,000 chats, one of them with 5,000 items, the way real use would write them. */
export function seed(data: string, chats = 5000, items = 5000) {
  const store = Store.open(data);
  const now = Date.now();
  const add = (chat: string, events: ChatEvent[], at: number) =>
    store.append(blankChat(chat), events, at);
  const agent = { provider: "scripted", model: "only", effort: null };
  for (let n = 1; n < chats; n++) {
    const topic = TOPICS[n % TOPICS.length]!;
    const project =
      n % 5
        ? {
            project: `~/code/app-${n % 9}`,
            name: `app-${n % 9}`,
            worktree: `~/code/app-${n % 9}`,
            branch: "main",
            main: true,
          }
        : null;
    const run = `r${n}`;
    add(
      id(n),
      [
        {
          type: "chat.created",
          title: `${topic}, take ${n}`,
          place: project,
          agent,
        },
        {
          type: "message.sent",
          message: { id: `m${n}`, text: `${topic} in the demo account` },
        },
        { type: "run.started", run },
        {
          type: "action.started",
          id: `a${n}`,
          label: "Clicking Save",
          detail: "getByRole('button')",
        },
        { type: "action.ended", id: `a${n}`, ok: n % 7 !== 0 },
        { type: "text.said", id: `t${n}`, text: "Here it is." },
        { type: "run.ended", run, reason: "done" },
        ...(n % 3 ? [{ type: "chat.seen" } as const] : []),
      ],
      now - n * 60_000,
    );
  }
  const long: ChatEvent[] = [
    { type: "chat.created", title: "A very long chat", place: null, agent },
  ];
  for (let n = 0; long.length < items; n++)
    long.push(
      {
        type: "message.sent",
        message: {
          id: `lm${n}`,
          text: `Change number ${n}: make the **title** a little larger, and keep the rest.`,
        },
      },
      { type: "run.started", run: `lr${n}` },
      {
        type: "action.started",
        id: `la${n}`,
        label: `Editing shot ${n}`,
        detail: "edit_video",
      },
      { type: "action.ended", id: `la${n}`, ok: true, note: "Done" },
      {
        type: "text.said",
        id: `lt${n}`,
        text: `Version ${n} has a larger title.\n\n- Nothing else changed\n- It is ${20 + (n % 9)} seconds long\n\n\`\`\`ts\nconst size = ${n};\n\`\`\``,
      },
      { type: "run.ended", run: `lr${n}`, reason: "done" },
    );
  // Runs are not items, so fill up with short messages until there are really this many.
  const { chat } = add(LONG, long, now);
  const missing = items - chat.items.length;
  if (missing > 0)
    store.append(
      chat,
      Array.from({ length: missing }, (_, n): ChatEvent => ({
        type: "text.said",
        id: `lx${n}`,
        text: `Note ${n}. The picture is ready.`,
      })),
      now,
    );
  store.close();
}
