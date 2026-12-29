import {
  ago,
  blankChat,
  type ChatSummary,
  ChatSummary as ChatSummarySchema,
  clock,
  describeTurn,
  evolve,
  formatSize,
  InstanceStatus,
  isSettingKey,
  lasted,
  LoginStatus,
  LogEntry,
  Provider,
  Settings,
  Storage,
  turnOf,
  VideoFile,
} from "@chat-studio/contracts";
import { instances } from "@chat-studio/server/instance";
import { cleanUp } from "@chat-studio/server/clean";
import { system } from "@chat-studio/server/system";
import { Schema } from "effect";

import { type Context, stopProcess } from "./context";
import { table } from "./output";
import { CliError, type Command, define, EXIT } from "./spec";

const { String: Text, Finite, Boolean: Flag, NullOr, Struct } = Schema;
const list = <S extends Schema.Constraint>(item: S) => Schema.Array(item);

const CHAT = {
  name: "chat",
  summary: "The chat's id, the start of it, or “latest”",
};

/** Finds a chat by its id, the start of its id, or “latest”. */
async function findChat(
  context: Context,
  wanted: string,
): Promise<ChatSummary> {
  const all = await context.read("chats.list", {});
  if (wanted === "latest") {
    if (!all[0])
      throw new CliError(
        "There are no chats yet.",
        EXIT.missing,
        'Start one with “chat-studio chats new "What the video should show"”.',
      );
    return all[0];
  }
  const found = all.filter(
    ({ id }) => id === wanted || (wanted.length >= 4 && id.startsWith(wanted)),
  );
  if (found.length === 1) return found[0]!;
  if (found.length > 1)
    throw new CliError(
      `${found.length} chats start with ${wanted}.`,
      EXIT.usage,
      "Use more of the id.",
    );
  throw new CliError(
    `There is no chat ${wanted}.`,
    EXIT.missing,
    "See them with “chat-studio chats list”.",
  );
}

const running = (
  context: Context,
  {
    name,
    url,
    data,
    pid,
    startedAt,
    checkout,
  }: Pick<
    typeof InstanceStatus.Type,
    "name" | "url" | "data" | "pid" | "startedAt" | "checkout"
  >,
) => {
  const { bold, dim, green, link } = context.style;
  return [
    `${green("●")} ${bold(name)} is running at ${link(url, url)}`,
    dim(`  process ${pid}, for ${lasted((Date.now() - startedAt) / 1000)}`),
    dim(`  from ${checkout}`),
    dim(`  data in ${data}`),
  ].join("\n");
};

const TIMELINE = Struct({
  at: Text,
  who: Schema.Literals(["person", "agent", "video", "app"]),
  text: Text,
  ok: Flag,
});
const ChatDetail = Struct({
  ...ChatSummarySchema.fields,
  timeline: list(TIMELINE),
  problems: list(
    Struct({ at: Text, step: Text, action: Text, what: Text, detail: Text }),
  ),
  ended: NullOr(Text),
});

/** Waits until a chat needs you or is done, and says what it does meanwhile. */
async function wait(context: Context, chat: string): Promise<ChatSummary> {
  let last = "";
  for (;;) {
    const summary = await findChat(context, chat);
    const view = describeTurn(summary);
    if (view.group !== "working" && summary.turn !== "working") return summary;
    if (view.title !== last)
      context.note(`${view.detail ? `${view.detail}: ` : ""}${view.title}`);
    last = view.title;
    await Bun.sleep(700);
  }
}

const told = (summary: ChatSummary, context: Context) => {
  const view = describeTurn(summary);
  const { bold, dim } = context.style;
  return `${bold(summary.title)}\n${view.title}${view.detail ? `. ${view.detail}` : ""}\n${dim(`chat ${summary.id}`)}`;
};

export const COMMANDS: Command[] = [
  define<typeof InstanceStatus.Type>({
    name: "open",
    summary: "Open Chat Studio in the browser, and start it if needed",
    flags: [
      { name: "no-browser", summary: "Start it without opening a browser" },
      { name: "chat", value: "<id>", summary: "Go straight to a chat" },
    ],
    examples: ["chat-studio open", "chat-studio open --chat latest"],
    output: InstanceStatus,
    async run({ flags }, context) {
      if (!(await context.running())) context.note("Starting Chat Studio…");
      await context.start();
      const chat =
        typeof flags.chat === "string"
          ? (await findChat(context, flags.chat)).id
          : null;
      const status = await context.call("app.status");
      if (!flags["no-browser"])
        await system
          .openUrl(chat ? `${status.url}/chat/${chat}` : status.url)
          .catch(({ message }: Error) => context.note(message));
      return status;
    },
    show: (status, context) => running(context, status),
  }),
  define<{ running: boolean; instance: typeof InstanceStatus.Type | null }>({
    name: "status",
    summary: "Show whether it runs and what it uses",
    examples: ["chat-studio status", "chat-studio status --json"],
    offline: true,
    output: Struct({ running: Flag, instance: NullOr(InstanceStatus) }),
    async run(_, context) {
      return (await context.running())
        ? { running: true, instance: await context.call("app.status") }
        : { running: false, instance: null };
    },
    show({ instance }, context) {
      const { style } = context;
      if (!instance)
        return `${style.dim("○")} Chat Studio is not running.\n${style.dim("  Start it with “chat-studio open”.")}`;
      const rows = instance.processes.map((each) => [
        each.name,
        each.chat?.slice(0, 8) ?? "",
        `${each.cpu}%`,
        formatSize(each.bytes),
      ]);
      return `${running(context, instance)}\n\n${table([{ title: "Part", flexible: true }, { title: "Chat" }, { title: "CPU", right: true }, { title: "Memory", right: true }], rows, style)}`;
    },
  }),
  define<
    {
      name: string;
      running: boolean;
      url: string;
      checkout: string;
      data: string;
      pid: number | null;
    }[]
  >({
    name: "instances",
    summary: "List every instance, one for each worktree that ran it",
    examples: ["chat-studio instances"],
    offline: true,
    output: list(
      Struct({
        name: Text,
        running: Flag,
        url: Text,
        checkout: Text,
        data: Text,
        pid: NullOr(Finite),
      }),
    ),
    run: async () =>
      (await instances()).map(
        ({ instance: { name, url, checkout, data, pid }, running }) => ({
          name,
          running,
          url,
          checkout,
          data,
          pid: running ? pid : null,
        }),
      ),
    show(all, { style }) {
      if (all.length === 0)
        return "No instance has run yet.\nStart one with “chat-studio open”.";
      return table(
        [
          { title: "" },
          { title: "Name", paint: style.bold },
          { title: "Address", flexible: true },
          { title: "Worktree", flexible: true, paint: style.dim },
        ],
        all.map((each) => [
          each.running ? style.green("●") : style.dim("○"),
          each.name,
          each.running ? each.url : "not running",
          each.checkout,
        ]),
        style,
      );
    },
  }),
  define<{ stopped: string[] }>({
    name: "stop",
    summary:
      "Stop it, with its agents, browsers, encoders and the apps that agents started",
    flags: [{ name: "all", summary: "Stop every instance" }],
    examples: ["chat-studio stop", "chat-studio stop --all"],
    output: Struct({ stopped: list(Text) }),
    async run({ flags }, context) {
      const mine = (await context.identity()).name;
      const targets = (await instances()).filter(
        (each) => each.running && (flags.all || each.instance.name === mine),
      );
      const gone = await Promise.all(
        targets.map(({ instance }) => stopProcess(instance.pid)),
      );
      const left = targets.filter((_, i) => !gone[i]);
      if (left.length > 0)
        throw new CliError(
          `${left.map(({ instance }) => instance.name).join(", ")} did not stop.`,
          EXIT.failed,
          "Try “chat-studio clean” in a moment.",
        );
      return { stopped: targets.map(({ instance }) => instance.name) };
    },
    show: ({ stopped }, { style }) =>
      stopped.length > 0
        ? `${style.green("✓")} Stopped ${stopped.join(", ")}.`
        : "Nothing was running.",
  }),
  define<LoginStatus>({
    name: "login",
    summary: "Start Chat Studio when you sign in to the computer, or not",
    detail:
      "It starts in the background, without a browser. It is off until you turn it on. Only a person at a terminal can turn it on. To sign in to an agent, use the welcome page.",
    args: [
      {
        name: "action",
        summary: "“on”, “off” or “status”. “status” if left out",
        optional: true,
      },
    ],
    examples: ["chat-studio login on", "chat-studio login status --json"],
    offline: true,
    output: LoginStatus,
    async run({ args: { action = "status" } }, context) {
      if (!["on", "off", "status"].includes(action))
        throw new CliError(
          `“${action}” is not “on”, “off” or “status”.`,
          EXIT.usage,
        );
      if (action === "on" && !context.interactive)
        throw new CliError(
          "Only a person can turn this on.",
          EXIT.failed,
          "Run “chat-studio login on” in a terminal, or use Settings, What is running.",
        );
      if (action !== "status") await system.login.set(action === "on");
      return system.login.status();
    },
    show: ({ on, problem }, { style }) =>
      `${on ? `${style.green("●")} Chat Studio starts when you sign in to this computer.` : `${style.dim("○")} Chat Studio does not start by itself.`}${problem ? `\n${style.dim(`  ${problem}`)}` : ""}`,
  }),
  define<{
    ended: { instance: string; pid: number; name: string }[];
    forgotten: string[];
  }>({
    name: "clean",
    summary:
      "End what a crashed instance left running, and forget worktrees that are gone",
    detail:
      "Ends only programs that Chat Studio started, after checking that each one still is that program. It never deletes a chat or a video.",
    examples: ["chat-studio clean"],
    offline: true,
    output: Struct({
      ended: list(Struct({ instance: Text, pid: Finite, name: Text })),
      forgotten: list(Text),
    }),
    run: () => cleanUp(),
    show({ ended, forgotten }, { style }) {
      if (ended.length + forgotten.length === 0)
        return `${style.green("✓")} Nothing to clean up.`;
      return [
        ...ended.map(
          (each) =>
            `${style.green("✓")} Ended ${each.name}, process ${each.pid}, from ${each.instance}`,
        ),
        ...forgotten.map(
          (name) =>
            `${style.green("✓")} Forgot ${name}. Its worktree is gone, and its chats are still on disk.`,
        ),
      ].join("\n");
    },
  }),
  define<readonly ChatSummary[]>({
    name: "chats list",
    summary: "List chats, newest first",
    flags: [
      {
        name: "search",
        value: "<words>",
        summary: "Only chats that contain all of these words",
      },
      {
        name: "project",
        value: "<name>",
        summary: "Only chats about this project",
      },
      {
        name: "limit",
        value: "<n>",
        summary: "At most this many. 20 if left out",
      },
    ],
    examples: [
      "chat-studio chats list",
      'chat-studio chats list --search "send invoice" --json',
    ],
    offline: true,
    output: list(ChatSummarySchema),
    run: ({ flags }, context) =>
      context.read("chats.list", {
        limit: Number(flags.limit ?? 20),
        ...(typeof flags.search === "string" && { query: flags.search }),
        ...(typeof flags.project === "string" && { project: flags.project }),
      }),
    show(chats, { style }) {
      if (chats.length === 0) return "No chats found.";
      const tone = {
        working: style.blue,
        "needs-you": style.yellow,
        ready: style.green,
        quiet: style.dim,
      };
      return table(
        [
          { title: "Chat", paint: style.dim },
          { title: "Title", flexible: true, paint: style.bold },
          { title: "State", flexible: true },
          { title: "Project", flexible: true, paint: style.dim },
          { title: "Videos", right: true },
          { title: "When", right: true, paint: style.dim },
        ],
        chats.map((chat) => {
          const view = describeTurn(chat);
          return [
            chat.id.slice(0, 8),
            chat.title,
            tone[view.tone](view.title),
            chat.place?.name ?? "",
            String(chat.videos.length),
            ago(chat.updatedAt, Date.now()),
          ];
        }),
        style,
      );
    },
  }),
  define<typeof ChatDetail.Type>({
    name: "chats show",
    summary: "Show what happened in a chat, and what went wrong",
    detail:
      "“problems” lists each action that did not work, with the exact action and what the app answered. “ended” is “done” when the agent finished, null while it still works, and otherwise why it ended.",
    args: [CHAT],
    examples: [
      "chat-studio chats show latest",
      "chat-studio chats show 3f2a91bc --json",
    ],
    offline: true,
    output: ChatDetail,
    async run({ args }, context) {
      const summary = await findChat(context, args.chat!);
      const events = await context.read("chats.log", { chat: summary.id });
      const state = events.reduce(evolve, blankChat(summary.id));
      const timeline: (typeof TIMELINE.Type)[] = [];
      const problems: (typeof ChatDetail.Type)["problems"][number][] = [];
      const actions = new Map<
        string,
        { label: string; detail: string; step: string }
      >();
      let plan: readonly string[] = [];
      let step = "";
      let ended: string | null = null;
      for (const { at: ms, event } of events) {
        const at = new Date(ms).toISOString();
        const add = (
          who: (typeof TIMELINE.Type)["who"],
          text: string,
          ok = true,
        ) => timeline.push({ at, who, text, ok });
        if (event.type === "message.sent")
          add(
            "person",
            event.message.about
              ? `${event.message.text} (about ${event.message.about.label})`
              : event.message.text,
          );
        if (event.type === "text.said") add("agent", event.text);
        if (event.type === "plan.set")
          [plan, step] = [event.steps, event.steps[0] ?? ""];
        if (event.type === "step.begun") step = plan[event.step] ?? step;
        if (event.type === "action.started") {
          actions.set(event.id, {
            label: event.label,
            detail: event.detail,
            step,
          });
          add("agent", event.label);
        }
        if (event.type === "action.ended" && !event.ok) {
          const action = actions.get(event.id);
          add("app", event.note ?? "It did not work", false);
          problems.push({
            at,
            step: action?.step ?? "",
            action: action?.label ?? "",
            what: event.note ?? "It did not work",
            detail: action?.detail ?? "",
          });
        }
        if (event.type === "video.made")
          add(
            "video",
            `${event.video.title}, version ${event.video.version}, ${clock(event.video.seconds)}`,
          );
        if (event.type === "question.asked")
          add("agent", `Asked: ${event.text}`);
        if (event.type === "run.ended") {
          ended = event.error ?? event.reason;
          if (event.reason !== "done") {
            add("app", event.error ?? `The run was ${event.reason}`, false);
            problems.push({
              at,
              step,
              action: "The run",
              what: event.error ?? event.reason,
              detail:
                event.reason === "failed"
                  ? `chat-studio logs --chat ${summary.id} --level error`
                  : "",
            });
          }
        }
      }
      return {
        ...summary,
        timeline,
        problems,
        ended: turnOf(state) === "yours" ? ended : null,
      };
    },
    show(chat, context) {
      const { style } = context;
      const who = {
        person: style.blue("You"),
        agent: "Agent",
        video: style.green("Video"),
        app: style.red("  ✗"),
      };
      return `${told(chat, context)}\n\n${chat.timeline.map((line) => `${style.dim(line.at.slice(11, 19))}  ${who[line.who].padEnd(5)}  ${line.ok ? line.text : style.red(line.text)}`).join("\n")}`;
    },
  }),
  define<ChatSummary>({
    name: "chats new",
    summary: "Ask for a video in a new chat",
    detail: "Mention a project with @ and its path, as you would in the app.",
    args: [{ name: "text", summary: "What the video should show", rest: true }],
    flags: [
      {
        name: "model",
        value: "<id>",
        summary: "The model to use. See “chat-studio agents”",
      },
      {
        name: "effort",
        value: "<level>",
        summary: "The effort level, if the model has them",
      },
      { name: "worktree", value: "<path>", summary: "The checkout to work in" },
      { name: "wait", summary: "Wait until the agent is done or needs you" },
    ],
    examples: [
      'chat-studio chats new "Show how to export a report in @~/code/shop" --wait',
    ],
    output: ChatSummarySchema,
    async run({ args, flags }, context) {
      let agent;
      if (flags.model || flags.effort) {
        const providers = await context.call("agents.list");
        const usual = (await context.call("settings.get")).agent;
        const ready = providers.filter(({ state }) => state === "ready");
        const wanted =
          typeof flags.model === "string"
            ? flags.model
            : ready.some(({ id }) => id === usual?.provider)
              ? usual?.model
              : ready[0]?.models[0]?.id;
        const provider = providers.find(({ models }) =>
          models.some(({ id }) => id === wanted),
        );
        const model = provider?.models.find(({ id }) => id === wanted);
        if (!provider || !model)
          throw new CliError(
            `There is no model ${wanted}.`,
            EXIT.usage,
            "See them with “chat-studio agents”.",
          );
        const effort = typeof flags.effort === "string" ? flags.effort : null;
        if (effort && !model.efforts.includes(effort))
          throw new CliError(
            `${model.name} has no effort level ${effort}.`,
            EXIT.usage,
            `It has: ${model.efforts.join(", ") || "none"}.`,
          );
        agent = { provider: provider.id, model: model.id, effort };
      }
      const { chat } = await context.call("chats.create", {
        text: args.text!,
        ...(agent && { agent }),
        ...(typeof flags.worktree === "string" && { worktree: flags.worktree }),
      });
      return flags.wait ? wait(context, chat) : findChat(context, chat);
    },
    show: told,
  }),
  define<ChatSummary>({
    name: "chats send",
    summary: "Send a message to a chat",
    detail:
      "While the agent works, the message steers it. With --queue it waits until the agent is done. An open question is answered by it.",
    args: [CHAT, { name: "text", summary: "Your message", rest: true }],
    flags: [
      { name: "queue", summary: "Send it when the agent is done" },
      { name: "wait", summary: "Wait until the agent is done or needs you" },
    ],
    examples: [
      'chat-studio chats send latest "Zoom in when it publishes" --wait',
    ],
    output: ChatSummarySchema,
    async run({ args, flags }, context) {
      const { id } = await findChat(context, args.chat!);
      await context.call("chats.send", {
        chat: id,
        text: args.text!,
        how: flags.queue ? "queue" : "steer",
      });
      return flags.wait ? wait(context, id) : findChat(context, id);
    },
    show: told,
  }),
  ...(["pause", "resume", "stop"] as const).map((what) =>
    define<ChatSummary>({
      name: `chats ${what}`,
      summary: {
        pause: "Hold the agent before its next action",
        resume: "Let a paused agent go on",
        stop: "Stop the agent",
      }[what],
      args: [CHAT],
      examples: [`chat-studio chats ${what} latest`],
      output: ChatSummarySchema,
      async run({ args }, context) {
        const { id } = await findChat(context, args.chat!);
        await context.call("chats.do", { chat: id, what });
        return findChat(context, id);
      },
      show: told,
    }),
  ),
  define<{ chat: string; title: string; videos: number; bytes: number }>({
    name: "chats delete",
    summary: "Delete a chat with its videos and footage",
    detail:
      "Says what will go and asks first. A program must add --yes. A working chat is stopped first.",
    args: [CHAT],
    flags: [{ name: "yes", summary: "Do not ask" }],
    examples: [
      "chat-studio chats delete 3f2a91bc",
      "chat-studio chats delete 3f2a91bc --yes --json",
    ],
    output: Struct({ chat: Text, title: Text, videos: Finite, bytes: Finite }),
    async run({ args, flags }, context) {
      const { id, title } = await findChat(context, args.chat!);
      const size = await context.call("chats.size", { chat: id });
      await context.confirm(
        `Delete “${title}”, with ${size.videos} ${size.videos === 1 ? "video" : "videos"}${size.versions > size.videos ? ` in ${size.versions} versions` : ""} (${formatSize(size.videoBytes)}) and ${formatSize(size.footageBytes)} of footage?${size.working ? " The agent is working and will be stopped." : ""} This cannot be undone.`,
        flags.yes === true,
      );
      const { bytes } = await context.call("chats.delete", { chat: id });
      return { chat: id, title, videos: size.videos, bytes };
    },
    show: ({ title, bytes }, { style }) =>
      `${style.green("✓")} Deleted “${title}”. ${formatSize(bytes)} is free again.`,
  }),
  define<readonly (typeof VideoFile.Type)[]>({
    name: "videos",
    summary: "List finished videos, with their files and raw footage",
    detail:
      "The last one made comes first. “newest” marks the newest version of each video, “seconds” is its length, and “madeAt” is in milliseconds since 1970.",
    flags: [
      { name: "chat", value: "<id>", summary: "Only videos of this chat" },
      { name: "all", summary: "Also older versions" },
    ],
    examples: ["chat-studio videos", "chat-studio videos --chat latest --json"],
    offline: true,
    output: list(VideoFile),
    async run({ flags }, context) {
      const chat =
        typeof flags.chat === "string"
          ? (await findChat(context, flags.chat)).id
          : undefined;
      const all = await context.read("videos.list", chat ? { chat } : {});
      return flags.all ? all : all.filter(({ newest }) => newest);
    },
    show(videos, { style }) {
      if (videos.length === 0) return "No videos found.";
      return videos
        .map((video) =>
          `${style.bold(video.title)}  ${style.dim(`version ${video.version}, ${clock(video.seconds)}, ${video.width}×${video.height}, ${formatSize(video.bytes)}`)}\n  ${style.link(video.file, `file://${encodeURI(video.file)}`)}\n${video.footage.map((folder) => style.dim(`  footage ${folder}`)).join("\n")}`.trimEnd(),
        )
        .join("\n\n");
    },
  }),
  define<Partial<typeof Settings.Type>>({
    name: "settings",
    summary: "Show all settings, or one",
    args: [{ name: "key", summary: "One setting", optional: true }],
    examples: ["chat-studio settings", "chat-studio settings videoSize --json"],
    offline: true,
    output: Schema.Record(Text, Schema.Unknown),
    async run({ args }, context) {
      const all = await context.read("settings.get", {});
      if (!args.key) return all;
      if (!isSettingKey(args.key))
        throw new CliError(
          `There is no setting ${args.key}.`,
          EXIT.missing,
          `Settings: ${Object.keys(all).join(", ")}.`,
        );
      return { [args.key]: all[args.key] };
    },
    show: (settings, { style }) =>
      table(
        [
          { title: "Setting", paint: style.bold },
          { title: "Value", flexible: true },
        ],
        Object.entries(settings).map(([key, value]) => [
          key,
          typeof value === "string" ? value : JSON.stringify(value),
        ]),
        style,
      ),
  }),
  define<Partial<typeof Settings.Type>>({
    name: "settings set",
    summary: "Change a setting",
    detail:
      'It changes the app at once, and the videos that are made from now on. Finished videos stay as they are. A value that is not plain text is written as JSON, such as true, 80 or \'{"backdrop":"paper"}\'. For “look”, give only the parts to change.',
    args: [
      { name: "key", summary: "The setting" },
      { name: "value", summary: "Its new value", rest: true },
    ],
    examples: [
      "chat-studio settings set captions false",
      "chat-studio settings set videoSize 1080×1920",
      'chat-studio settings set look \'{"backdrop":"paper"}\'',
    ],
    output: Schema.Record(Text, Schema.Unknown),
    async run({ args }, context) {
      const { key = "", value: raw = "" } = args;
      if (!isSettingKey(key))
        throw new CliError(
          `There is no setting ${key}.`,
          EXIT.usage,
          "See them with “chat-studio settings”.",
        );
      const now = (await context.call("settings.get"))[key];
      let value: unknown = raw;
      // A setting that holds text keeps text, so “60” stays the choice “60”.
      if (typeof now !== "string") {
        try {
          value = JSON.parse(raw);
        } catch {
          throw new CliError(
            `${key} is not plain text, so write it as JSON.`,
            EXIT.usage,
            `It is now ${JSON.stringify(now)}.`,
          );
        }
      }
      if (key === "look" && typeof value === "object" && value !== null) {
        const [old, change] = [
          now as (typeof Settings.Type)["look"],
          value as Partial<(typeof Settings.Type)["look"]>,
        ];
        value = {
          ...old,
          ...change,
          cursor: { ...old.cursor, ...change.cursor },
        };
      }
      const next = await context.call("settings.set", {
        change: { [key]: value },
      });
      return { [key]: next[key] };
    },
    show: (changed, { style }) =>
      Object.entries(changed)
        .map(
          ([key, value]) =>
            `${style.green("✓")} ${style.bold(key)} is now ${typeof value === "string" ? value : JSON.stringify(value)}`,
        )
        .join("\n"),
  }),
  define<readonly (typeof LogEntry.Type)[]>({
    name: "logs",
    summary: "Read the app's own log",
    detail:
      "With --follow it keeps printing until you press Ctrl+C. With --json as well, it prints one entry per line.",
    flags: [
      { name: "follow", summary: "Keep printing new lines" },
      {
        name: "level",
        value: "<level>",
        summary: "debug, info, warn or error. info if left out",
      },
      { name: "chat", value: "<id>", summary: "Only lines about this chat" },
      {
        name: "limit",
        value: "<n>",
        summary: "How many lines. 50 if left out",
      },
    ],
    examples: [
      "chat-studio logs --follow",
      "chat-studio logs --level error --json",
    ],
    offline: true,
    output: list(LogEntry),
    async run({ flags }, context) {
      const level = (flags.level ?? "info") as (typeof LogEntry.Type)["level"];
      if (!["debug", "info", "warn", "error"].includes(level))
        throw new CliError(
          `${level} is not a level.`,
          EXIT.usage,
          "Use debug, info, warn or error.",
        );
      const chat =
        typeof flags.chat === "string"
          ? (await findChat(context, flags.chat)).id
          : undefined;
      const ask = (after?: string) =>
        context.read("app.log", {
          level,
          limit: Number(flags.limit ?? 50),
          ...(chat && { chat }),
          ...(after && { after }),
        });
      let entries = await ask();
      if (!flags.follow) return entries;
      let last = new Date().toISOString();
      for (;;) {
        for (const entry of entries)
          process.stdout.write(
            `${context.json ? JSON.stringify(entry) : line(entry, context)}\n`,
          );
        // A quiet moment must not move the mark, or the next line falls before it.
        last = entries.at(-1)?.at ?? last;
        await Bun.sleep(500);
        entries = await ask(last);
      }
    },
    show: (entries, context) =>
      entries.length > 0
        ? entries.map((entry) => line(entry, context)).join("\n")
        : "Nothing in the log.",
  }),
  define<readonly (typeof Provider.Type)[]>({
    name: "agents",
    summary: "List agents, their models and effort levels",
    examples: ["chat-studio agents --json"],
    output: list(Provider),
    run: (_, context) => context.call("agents.list"),
    show: (providers, { style }) =>
      providers
        .map(
          ({ name, state, problem, models }) =>
            `${state === "ready" ? style.green("●") : style.yellow("○")} ${style.bold(name)} ${problem ?? ""}\n${
              models.length
                ? table(
                    [
                      { title: "  Model" },
                      { title: "Name", flexible: true },
                      {
                        title: "Effort levels",
                        paint: style.dim,
                        flexible: true,
                      },
                    ],
                    models.map((model) => [
                      `  ${model.id}`,
                      model.name,
                      model.efforts.join(", "),
                    ]),
                    style,
                  )
                : ""
            }`,
        )
        .join("\n\n"),
  }),
  define<typeof Storage.Type>({
    name: "storage",
    summary: "Show where videos are kept and how much space they use",
    examples: ["chat-studio storage"],
    offline: true,
    output: Storage,
    run: (_, context) => context.read("storage.get", {}),
    show: ({ folder, videos, footage, other, free }, { style }) =>
      `${style.bold(folder)}\n${table(
        [{ title: "" }, { title: "", right: true }],
        [
          [`${videos.count} videos`, formatSize(videos.bytes)],
          ["Raw footage", formatSize(footage)],
          ["Files and pictures", formatSize(other)],
          ["Free on this disk", formatSize(free)],
        ],
        style,
      )
        .split("\n")
        .slice(1)
        .join("\n")}`,
  }),
];

const line = (entry: typeof LogEntry.Type, { style }: Context) => {
  const paint = {
    debug: style.dim,
    info: (text: string) => text,
    warn: style.yellow,
    error: style.red,
  }[entry.level];
  const data = entry.data
    ? ` ${style.dim(JSON.stringify(entry.data).slice(0, 400))}`
    : "";
  return `${style.dim(entry.at.slice(0, 19).replace("T", " "))} ${paint(entry.level.padEnd(5))} ${entry.message}${data}`;
};
