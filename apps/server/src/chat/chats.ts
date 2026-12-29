import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import {
  type About,
  type AgentChoice,
  type Attachment,
  blankChat,
  type ChatCommand,
  type ChatEvent,
  type ChatState,
  type ChatSummary,
  decide,
  type InputOf,
  type LiveWindow,
  mentionsIn,
  type Message,
  type Pointer,
  type Live,
  type SavedEvent,
  shortenMentions,
  summarize,
} from "@chat-studio/contracts";

import type { Agents } from "../agents/agents";
import type {
  AgentEvent,
  AgentMessage,
  AgentProvider,
  AgentSession,
  Picture,
  Request,
  Verdict,
} from "../agents/provider";
import { judgeCommand } from "../browser/commands";
import { SKILL } from "../os/resolver";
import { checkPlace, expand, placeIn, placeOf } from "../projects";
import { messageOf, Refusal } from "../refusal";
import { tidy } from "../video/maker";
import { instructions, recap } from "./instructions";
import { studioTools } from "./tools";
import { Run, type Services, Stopped, Workspace } from "./workspace";

export interface ChatsOutput {
  events(chat: string, saved: readonly SavedEvent[]): void;
  summary(summary: ChatSummary): void;
  gone(chat: string): void;
  live(chat: string, live: Live): void;
  windows(chat: string, windows: LiveWindow[]): void;
  pointer(chat: string, pointer: Pointer): void;
}

export interface ChatsOptions extends Services {
  agents: Agents;
  output: ChatsOutput;
  /** Where uploads wait until their message is sent. */
  uploads: string;
  /** How long a quiet chat keeps its browser and agent, in milliseconds. */
  idle: number;
}

const IMAGE = /^image\/(png|jpeg|gif|webp)$/;
const IMAGE_BYTES = 4_500_000;

/** Owns every chat. All changes to a chat go through `#commit`, one after the other. */
export class Chats {
  readonly #states = new Map<string, ChatState>();
  readonly #spaces = new Map<string, Workspace>();
  readonly #deleting = new Map<string, Promise<number>>();
  readonly #packing = new Map<string, AbortController>();
  /** Runs that wait for a free place, oldest first. */
  readonly #line: { run: Run; go: () => void }[] = [];
  readonly #working = new Set<Run>();
  readonly #timer: ReturnType<typeof setInterval>;
  #closing = false;

  constructor(readonly options: ChatsOptions) {
    this.#timer = setInterval(
      () => void this.#rest(),
      Math.min(30_000, Math.max(200, options.idle / 4)),
    );
  }

  // ── State ─────────────────────────────────────────────────────────────

  get(id: string): ChatState {
    let chat = this.#states.get(id);
    if (!chat) {
      chat = this.options.store.chat(id) ?? undefined;
      if (!chat || this.#deleting.has(id))
        throw new Refusal("That chat does not exist.", "missing");
      this.#states.set(id, chat);
      // Quiet chats can be read again at any time, so only recent ones stay in memory.
      if (this.#states.size > 40)
        for (const [other, state] of this.#states) {
          if (this.#states.size <= 40) break;
          if (!state.run && other !== id && !this.#spaces.has(other))
            this.#states.delete(other);
        }
    }
    return chat;
  }

  #commit(id: string, events: readonly ChatEvent[]) {
    if (events.length === 0) return;
    const { chat, saved } = this.options.store.append(this.get(id), events);
    this.#states.set(id, chat);
    this.options.output.events(id, saved);
    this.options.output.summary(summarize(chat));
    this.#spaces.get(id)?.changed();
  }

  #ask(id: string, command: ChatCommand) {
    const decision = decide(this.get(id), command);
    if (!decision.ok) throw new Refusal(decision.reason);
    this.#commit(id, decision.events);
  }

  space(id: string): Workspace {
    let space = this.#spaces.get(id);
    if (!space) {
      this.get(id);
      const { output } = this.options;
      space = new Workspace(
        id,
        this.options,
        () => this.get(id),
        (...events) => this.#commit(id, events),
        {
          live: (live) => output.live(id, live),
          windows: (windows) => output.windows(id, windows),
          pointer: (pointer) => output.pointer(id, pointer),
        },
        {
          take: (run) => this.#take(this.space(id), run),
          leave: (run) => this.#leave(run),
        },
      );
      this.#spaces.set(id, space);
    }
    return space;
  }
  /** The chat's browser and agent, if it has any right now. */
  peek(id: string): Workspace | undefined {
    return this.#spaces.get(id);
  }
  /** Chats with a run, whether it works or waits. */
  get working() {
    return [...this.#spaces.values()].filter(({ run }) => run).length;
  }

  // ── What you can ask ──────────────────────────────────────────────────

  provider(id: string): AgentProvider {
    return this.options.agents.get(id);
  }

  /** What a new chat starts with: your choice, or the first agent that is ready. */
  async defaultAgent(): Promise<AgentChoice> {
    const { agent } = this.options.settings();
    const { agents } = this.options;
    const saved = agents.providers.find(({ id }) => id === agent?.provider);
    const problems: string[] = [];
    for (const provider of new Set([
      ...(saved ? [saved] : []),
      ...agents.providers,
    ])) {
      const { state, problem } = await agents.health(provider);
      if (state !== "ready") {
        if (problem) problems.push(problem);
        continue;
      }
      if (agent && provider === saved) return agent;
      const [model] = await provider.models();
      if (model)
        return { provider: provider.id, model: model.id, effort: null };
    }
    throw new Refusal(
      problems.join(" ") || "No agent is available.",
      "missing",
    );
  }

  async create(input: InputOf<"chats.create">): Promise<string> {
    if (this.#closing) throw new Refusal("Chat Studio is closing.");
    if (!input.text.trim() && !input.files?.length)
      throw new Refusal("The message is empty.", "invalid");
    const [agent, place] = await Promise.all([
      input.agent ?? this.defaultAgent(),
      input.worktree
        ? placeOf(input.worktree)
        : placeIn(mentionsIn(input.text)),
    ]);
    this.provider(agent.provider);
    const id = input.id ?? crypto.randomUUID();
    // Asked before, but the answer was lost.
    if (this.options.store.chat(id)) {
      await this.#send(id, input, "steer");
      return id;
    }
    const title =
      shortenMentions(input.text)
        .trim()
        .split("\n")[0]!
        .replace(/[*_`#]/g, "")
        .slice(0, 70) || "New video";
    this.#states.set(id, blankChat(id));
    this.#commit(id, [{ type: "chat.created", title, place, agent }]);
    await this.#send(id, input, "steer");
    return id;
  }

  async send(input: InputOf<"chats.send">) {
    const chat = this.get(input.chat);
    // The first folder you mention becomes the chat's project.
    if (!chat.place && !chat.run) {
      const place = await placeIn(mentionsIn(input.text));
      if (place) this.#commit(input.chat, [{ type: "place.changed", place }]);
    }
    await this.#send(input.chat, input, input.how ?? "steer");
  }

  async #send(
    id: string,
    input: {
      id?: string;
      text: string;
      about?: About;
      files?: readonly Attachment[];
    },
    how: "steer" | "queue",
  ) {
    const has = (chat: ChatState) =>
      chat.queue.some((each) => each.id === input.id) ||
      chat.items.some((item) => item.kind === "user" && item.id === input.id);
    if (has(this.get(id))) return;
    const files = await this.#keepFiles(id, input.files ?? []);
    const chat = this.get(id);
    if (has(chat)) return;
    const message: Message = {
      id: input.id ?? crypto.randomUUID(),
      text: input.text,
      ...(input.about && { about: input.about }),
      ...(files.length > 0 && { files }),
    };
    const command: ChatCommand = {
      type: "send",
      message,
      how,
      canSteer: this.provider(chat.agent.provider).can.steer,
      run: crypto.randomUUID(),
    };
    const { question } = chat;
    this.#ask(id, command);
    const now = this.get(id);
    const space = this.space(id);
    if (!chat.run) return this.#begin(space, command.run, message);
    if (question && now.question !== question) {
      // The message was the answer. The agent gets it from the question it waits in.
      space.answers.get(question)?.(
        await this.#compose(id, message).then(({ text }) => text),
      );
      return;
    }
    if (now.queue.some((each) => each.id === message.id)) return;
    space.unread.push(message);
    void this.#hand(space);
  }

  do(input: InputOf<"chats.do">) {
    const { chat: id, what } = input;
    if (what === "sendQueued") return this.#next(id);
    this.#ask(id, { type: what });
    const space = this.space(id);
    if (space.chrome) space.chrome.personDrives = what === "takeControl";
    if (what === "stop") void this.#halt(space);
    if (what === "handBack") this.#handedBack(space);
    if (what === "handBack" || what === "resume")
      void this.#finish(space, space.run);
  }

  answer({ chat, question, answer }: InputOf<"chats.answer">) {
    this.#ask(chat, { type: "answer", question, answer });
    this.space(chat).answers.get(question)?.(answer);
  }

  unqueue({ chat, message }: InputOf<"chats.unqueue">) {
    this.#ask(chat, { type: "unqueue", id: message });
  }

  async edit({ chat: id, title, pinned, seen, agent }: InputOf<"chats.edit">) {
    const chat = this.get(id);
    if (agent) {
      const provider = this.provider(agent.provider);
      const model = (await provider.models()).find(
        (each) => each.id === agent.model,
      );
      if (!model)
        throw new Refusal(
          "That model is not available any more. Choose another one.",
          "missing",
        );
      if (agent.effort && !model.efforts.includes(agent.effort))
        throw new Refusal(
          `${model.name} does not have the effort level ${agent.effort}.`,
          "invalid",
        );
      if (chat.run && agent.provider !== chat.agent.provider)
        throw new Refusal(
          "Wait until the agent is done, then choose another one.",
        );
    }
    this.#commit(id, [
      ...(title?.trim()
        ? [{ type: "chat.renamed" as const, title: title.trim().slice(0, 120) }]
        : []),
      ...(pinned !== undefined && pinned !== chat.pinned
        ? [{ type: "chat.pinned" as const, pinned }]
        : []),
      ...(seen && this.get(id).unseen ? [{ type: "chat.seen" as const }] : []),
      ...(agent ? [{ type: "agent.chosen" as const, agent }] : []),
    ]);
    if (!agent) return;
    const space = this.#spaces.get(id);
    if (agent.provider !== chat.agent.provider) await space?.closeSession();
    else
      await space?.session?.configure(agent).catch(() => space.closeSession());
  }

  async place(id: string, worktree: string | null) {
    const chat = this.get(id);
    if (chat.run)
      throw new Refusal(
        "Wait until the agent is done, or stop it, then choose another worktree.",
      );
    const place = worktree === null ? null : await placeOf(worktree);
    if (worktree !== null && !place)
      throw new Refusal(`${worktree} does not exist.`, "missing");
    if (place?.worktree === chat.place?.worktree) return place;
    this.#commit(id, [{ type: "place.changed", place }]);
    // The windows show the other worktree's app, and the agent's memory belongs to its folder.
    const space = this.#spaces.get(id);
    await Promise.all([space?.closeSession(), space?.closeBrowser()]);
    await this.options.apps.release(id);
    return place;
  }

  undoStyle(id: string, item: string) {
    const found = this.get(id).items.find((each) => each.id === item);
    if (found?.kind !== "style")
      throw new Refusal("That change is not in this chat.", "missing");
    this.options.changeSettings({
      look: found.undone ? found.after : found.before,
    });
    this.#commit(id, [
      { type: "style.undone", id: item, undone: !found.undone },
    ]);
  }

  /** Stops the chat if it works, then removes it. Asking twice gives the same answer, and a crash cannot leave half of it. */
  delete(id: string): Promise<number> {
    let deleting = this.#deleting.get(id);
    if (!deleting) {
      const chat = this.get(id);
      if (this.options.storage.moving)
        throw new Refusal(
          "Your videos are being moved. Delete the chat when that is done.",
        );
      deleting = (async () => {
        if (chat.run) {
          this.#ask(id, { type: "stop" });
          await this.#halt(this.space(id));
        }
        const { bytes } = await this.options.storage
          .sizeOfChat(this.get(id))
          .catch(() => ({ bytes: 0 }));
        this.#deleting.set(id, deleting!);
        this.options.store.markDeleting(id);
        this.options.output.gone(id);
        this.#packing.get(id)?.abort();
        const space = this.#spaces.get(id);
        this.#spaces.delete(id);
        await space?.close();
        this.#states.delete(id);
        await this.options.storage.remove(id);
        this.options.store.forget(id);
        this.options.log.info("Chat deleted", { chat: id, bytes });
        return bytes;
      })().finally(() => this.#deleting.delete(id));
      this.#deleting.set(id, deleting);
    }
    return deleting;
  }

  // ── The agent's run ───────────────────────────────────────────────────

  #begin(space: Workspace, id: string, message: Message) {
    const run = new Run(id);
    space.run = run;
    space.unread.push(message);
    space.lastUsed = Date.now();
    space.setLive({ text: "", job: null, waiting: false });
    void this.#work(space, run).catch((error: unknown) =>
      this.#fail(space, run, error),
    );
  }

  /** Waits for a free place among the working agents, and shows that it waits. */
  async #take(space: Workspace, run: Run) {
    if (run.admitted) return;
    if (this.#working.size < Number(this.options.settings().atOnce)) {
      this.#working.add(run);
      run.admitted = true;
      return;
    }
    space.setLive({ waiting: true });
    await new Promise<void>((resolve, reject) => {
      const place = { run, go: resolve };
      this.#line.push(place);
      run.abort.signal.addEventListener("abort", () => {
        const at = this.#line.indexOf(place);
        if (at >= 0) this.#line.splice(at, 1);
        reject(new Stopped());
      });
    });
    space.setLive({ waiting: false });
  }

  #leave(run: Run) {
    run.admitted = false;
    if (!this.#working.delete(run)) return;
    while (
      this.#line.length > 0 &&
      this.#working.size < Number(this.options.settings().atOnce)
    ) {
      const next = this.#line.shift()!;
      this.#working.add(next.run);
      next.run.admitted = true;
      next.go();
    }
  }

  async #work(space: Workspace, run: Run) {
    await this.#take(space, run);
    if (run.over) throw new Stopped();
    const chat = this.get(space.id);
    if (chat.place) {
      const { place, problem } = await checkPlace(chat.place);
      if (problem) throw new Refusal(problem, "missing");
      if (JSON.stringify(place) !== JSON.stringify(chat.place))
        this.#commit(space.id, [{ type: "place.changed", place }]);
    }
    const session = await this.#session(space);
    if (run.over) throw new Stopped();
    space.ready = true;
    await this.#hand(space, session.isNew ? recap(this.get(space.id)) : null);
  }

  /** Hands over what you wrote, in order and one batch at a time. */
  async #hand(space: Workspace, before: string | null = null) {
    const { run } = space;
    if (space.handing || !run || !space.ready) return;
    space.handing = true;
    try {
      while (space.unread.length > 0 && space.run === run && space.session) {
        const batch = [...space.unread];
        const parts = await Promise.all(
          batch.map((message) => this.#compose(space.id, message)),
        );
        const { session } = space;
        if (space.run !== run || !session) return;
        space.unread.splice(0, batch.length);
        const words = parts.map((part) => part.text).join("\n\n");
        const missed = space.missed.splice(0);
        const text =
          missed.length > 0
            ? `(I stopped you before. You may not have read what I wrote then: ${missed.join(" / ")})\n\n${words}`
            : words;
        const message = {
          text: before ? `${before}\n\n${text}` : text,
          pictures: parts.flatMap((part) => part.pictures),
        };
        before = null;
        if (session.idle) session.send(message);
        else {
          space.steered.push(words);
          session.steer(message);
        }
        run.turnOver = false;
      }
    } finally {
      space.handing = false;
      // Another run may have begun while this one prepared its last message.
      if (space.run && space.run !== run) void this.#hand(space);
    }
  }

  async #session(space: Workspace): Promise<{ isNew: boolean }> {
    await space.closing;
    if (space.session) return { isNew: false };
    const chat = this.get(space.id);
    const provider = this.provider(chat.agent.provider);
    const { state, problem } = await this.options.agents.health(provider, true);
    if (state !== "ready")
      throw new Refusal(problem ?? `${provider.name} is not ready.`, "missing");
    const work = await space.folder("work");
    const settings = this.options.settings();
    const options = {
      cwd: chat.place ? expand(chat.place.worktree) : work,
      folders: [this.options.storage.chatFolder(space.id)],
      instructions: instructions({
        chat,
        settings,
        notes: chat.place ? this.options.store.notes(chat.place.project) : [],
        work,
        cli: this.options.cli,
        skill: SKILL,
        narration: settings.narrate,
      }),
      tools: studioTools(space),
      choice: chat.agent,
      authorize: (request: Request) => this.#authorize(space, request),
      env: this.options.processes.env(),
      started: (pid: number, name: string) =>
        void this.options.processes.adopt(pid, {
          role: "agent",
          name,
          chat: space.id,
        }),
    };
    const session = chat.resume
      ? await provider.resume(chat.resume, options)
      : await provider.start(options);
    space.session = session;
    space.log.info("Agent started", {
      provider: provider.id,
      model: chat.agent.model,
      effort: chat.agent.effort,
      resumed: chat.resume !== null,
    });
    void this.#listen(space, session);
    return { isNew: chat.resume === null };
  }

  async #listen(space: Workspace, session: AgentSession) {
    for await (const event of session.events) {
      if (space.session !== session) continue;
      try {
        await this.#hear(space, session, event);
      } catch (error) {
        space.log.error("An agent event could not be handled", {
          event: event.type,
          error: messageOf(error),
        });
      }
    }
  }

  async #hear(space: Workspace, session: AgentSession, event: AgentEvent) {
    const { run } = space;
    if (event.type === "resumable") {
      if (this.get(space.id).resume !== event.token)
        this.#commit(space.id, [{ type: "run.resumable", token: event.token }]);
      return;
    }
    if (event.type === "failed") {
      space.session = null;
      if (!run || run.over) return;
      // It lost its memory of this chat. Start a new conversation that is told what happened.
      const chat = this.get(space.id);
      if (event.forgotten && chat.resume) {
        this.#commit(space.id, [
          { type: "agent.chosen", agent: { ...chat.agent, provider: "" } },
          { type: "agent.chosen", agent: chat.agent },
        ]);
        const last = chat.items.findLast((item) => item.kind === "user");
        if (last?.kind === "user") {
          space.ready = false;
          space.unread.unshift(last.message);
          return this.#work(space, run).catch((error: unknown) =>
            this.#fail(space, run, error),
          );
        }
      }
      this.#fail(space, run, new Refusal(event.message, "failed"));
      return;
    }
    // Late words from a run you stopped belong to nobody.
    if (!run || run.over) return;
    space.lastUsed = Date.now();
    switch (event.type) {
      case "words":
        space.setLive({ text: space.live.text + event.text });
        return;
      case "said":
        space.setLive({ text: "" });
        this.#commit(space.id, [
          { type: "text.said", id: crypto.randomUUID(), text: event.text },
        ]);
        return;
      case "tool.started":
        this.#commit(space.id, [
          {
            type: "action.started",
            id: event.id,
            label: event.label,
            detail: event.detail.slice(0, 4000),
          },
        ]);
        return;
      case "tool.ended":
        this.#commit(space.id, [
          {
            type: "action.ended",
            id: event.id,
            ok: event.ok,
            ...(event.note && { note: event.note }),
          },
        ]);
        return;
      case "turn.ended":
        run.turnOver = true;
        await this.#finish(space, run, session);
    }
  }

  /** Ends the run when the agent is done, no message of yours is unread, and you do not hold the windows. */
  async #finish(space: Workspace, run: Run | null, session = space.session) {
    if (
      !run?.turnOver ||
      run.over ||
      space.run !== run ||
      // Something you wrote is still on its way to the agent.
      space.unread.length > 0 ||
      (session && !session.idle)
    )
      return;
    if (this.get(space.id).hold === "driving") return;
    this.#end(space, run);
    this.#commit(space.id, [
      { type: "run.ended", run: run.id, reason: "done" },
    ]);
    space.log.info("Run done", { run: run.id });
    if (this.get(space.id).queue.length > 0) this.#next(space.id);
    else this.#tidyFootage(space.id);
  }

  /** Raw footage is large. It is packed while nobody waits for this chat. */
  #tidyFootage(id: string) {
    if (this.options.storage.moving) return;
    const packing = new AbortController();
    this.#packing.set(id, packing);
    void this.options.maker
      .pack(id, this.options.storage.chatFolder(id), packing.signal)
      .catch((error: unknown) => {
        if (!packing.signal.aborted)
          this.options.log.warn("Footage was not packed", {
            chat: id,
            error: messageOf(error),
          });
      })
      .finally(() => {
        if (this.#packing.get(id) === packing) this.#packing.delete(id);
      });
  }

  #next(id: string) {
    const run = crypto.randomUUID();
    const [message] = this.get(id).queue;
    this.#ask(id, { type: "sendQueued", run });
    this.#begin(this.space(id), run, message!);
  }

  /** After this, nothing the run still does can change the chat. */
  #end(space: Workspace, run: Run) {
    run.abort.abort();
    if (space.run === run) space.run = null;
    space.ready = false;
    space.doings.length = 0;
    space.steered = [];
    space.answers.clear();
    if (space.chrome) space.chrome.personDrives = false;
    space.changed();
    space.setLive({ text: "", job: null, waiting: false });
    this.#leave(run);
  }

  async #halt(space: Workspace) {
    space.missed.push(...space.steered);
    if (space.run) this.#end(space, space.run);
    // Let it write down where it was, then close it. The next message opens the conversation again.
    await space.closeSession(true);
  }

  #fail(space: Workspace, run: Run, error: unknown) {
    if (run.over || error instanceof Stopped) return this.#leave(run);
    const message =
      error instanceof Refusal
        ? error.message
        : "Something went wrong inside Chat Studio. The log has the details.";
    space.log.error("Run failed", {
      run: run.id,
      error:
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
    this.#end(space, run);
    void space.closeSession();
    this.#commit(space.id, [
      { type: "run.ended", run: run.id, reason: "failed", error: message },
    ]);
  }

  #handedBack(space: Workspace) {
    const { run, session } = space;
    // A tool that waited tells the agent what you did. If the agent had already finished, this message does.
    if (!run?.turnOver || !session || space.doings.length === 0) return;
    const doings = space.doings.splice(0).join(", ");
    run.turnOver = false;
    session.send({
      text: `I used the windows myself: ${doings}. Look at them, and carry on from there.`,
      pictures: [],
    });
  }

  async #authorize(space: Workspace, request: Request): Promise<Verdict> {
    const { run } = space;
    try {
      await space.gate(run);
    } catch {
      return {
        allow: false,
        reason: "The person stopped this run. Do nothing more.",
      };
    }
    switch (request.kind) {
      case "read":
        return /(^|\/)(\.ssh|\.gnupg|\.aws|\.config\/gh|Keychains|chat-studio\/keys)(\/|$)/.test(
          request.path,
        )
          ? { allow: false, reason: "That folder holds the person's own keys." }
          : { allow: true };
      case "write": {
        const folder = this.options.storage.chatFolder(space.id);
        const path = expand(request.path);
        return path.startsWith(`${folder}/`) ||
          path.startsWith("/tmp/") ||
          path.startsWith("/private/tmp/")
          ? { allow: true }
          : {
              allow: false,
              reason: `Do not change the project's files. Put your own files in ${join(folder, "work")}.`,
            };
      }
      case "command": {
        const verdict = await judgeCommand(request.command, space.allowed);
        if (!("ask" in verdict)) return verdict;
        return {
          allow: false,
          reason: `This would change shared data on ${verdict.ask}. Call allow_writes for that host first, then run it again.`,
        };
      }
      case "fetch":
        return { allow: true };
      case "other":
        return { allow: true };
    }
  }

  // ── Messages ──────────────────────────────────────────────────────────

  async #keepFiles(
    id: string,
    files: readonly Attachment[],
  ): Promise<Attachment[]> {
    if (files.length === 0) return [];
    const folder = join(await this.options.storage.use(id), "uploads");
    return Promise.all(
      files.map(async (file) => {
        if (!/^[0-9a-f-]{36}$/.test(file.id))
          throw new Refusal("That file was not uploaded here.", "invalid");
        const target = join(folder, file.id);
        if (existsSync(target)) return file;
        const source = join(this.options.uploads, file.id);
        if (!existsSync(source))
          throw new Refusal(
            `“${file.name}” is no longer here. Add it again.`,
            "missing",
          );
        await mkdir(target, { recursive: true, mode: 0o700 });
        for (const name of await readdir(source))
          await copyFile(join(source, name), join(target, name));
        await rm(source, { recursive: true, force: true });
        return file;
      }),
    );
  }

  /** Your message as the agent reads it: the words, what they point at, and where the files are. */
  async #compose(id: string, message: Message): Promise<AgentMessage> {
    const parts = [message.text];
    if (message.about) {
      const { label, video, action } = message.about;
      parts.push(
        `(About: ${label}${video ? `. That is video “${video.id}” version ${video.version} at ${video.at.toFixed(1)} seconds` : ""}${action ? `. Action ${action}` : ""})`,
      );
    }
    const paths = mentionsIn(message.text).filter((path) =>
      existsSync(expand(path)),
    );
    if (paths.length > 0)
      parts.push(
        `(Mentioned on this computer: ${paths.map(expand).join(", ")})`,
      );
    const pictures: Picture[] = [];
    if (message.files?.length) {
      const folder = join(this.options.storage.chatFolder(id), "uploads");
      const lines: string[] = [];
      for (const file of message.files) {
        const path = join(folder, file.id, file.name);
        lines.push(
          `- ${path} (${file.type || file.kind}, ${file.size} bytes)${file.kind === "video" ? ". Watch it with see_video" : ""}`,
        );
        if (
          IMAGE.test(file.type) &&
          file.size < IMAGE_BYTES &&
          pictures.length < 6
        )
          pictures.push({
            type: file.type as Picture["type"],
            data: Buffer.from(await Bun.file(path).arrayBuffer()).toString(
              "base64",
            ),
          });
      }
      parts.push(`Attached files:\n${lines.join("\n")}`);
    }
    return { text: parts.filter(Boolean).join("\n\n"), pictures };
  }

  // ── Living and dying ──────────────────────────────────────────────────

  /** Puts everything in order after a start: runs that were cut off, deletes and drawings that were not finished. */
  async recover() {
    for (const id of this.options.store.deleting()) {
      try {
        await this.options.storage.remove(id);
        this.options.store.forget(id);
      } catch (error) {
        // One file that cannot be deleted must not keep everything else from starting. The next start tries again.
        this.options.log.warn("A deleted chat still has files", {
          chat: id,
          error: messageOf(error),
        });
      }
    }
    for (const summary of this.options.store.summaries()) {
      if (summary.turn === "yours") continue;
      const chat = this.get(summary.id);
      if (chat.run)
        this.#commit(summary.id, [
          { type: "run.ended", run: chat.run.id, reason: "lost" },
        ]);
      await tidy(this.options.storage.chatFolder(summary.id)).catch(
        (error: unknown) =>
          this.options.log.warn("Could not tidy a chat", {
            chat: summary.id,
            error: messageOf(error),
          }),
      );
    }
  }

  /** Closes browsers and agents that nobody has used for a while. */
  async #rest() {
    for (const [id, space] of [...this.#spaces]) {
      const used = Math.max(space.lastUsed, space.chrome?.lastUsed ?? 0);
      if (space.run || Date.now() - used < this.options.idle) continue;
      this.#spaces.delete(id);
      await space.close();
      space.log.info("Closed an idle browser and agent");
    }
  }

  async close() {
    this.#closing = true;
    clearInterval(this.#timer);
    for (const packing of this.#packing.values()) packing.abort();
    await Promise.all(
      [...this.#spaces.values()].map(async (space) => {
        const { run } = space;
        if (run) {
          this.#end(space, run);
          this.#commit(space.id, [
            { type: "run.ended", run: run.id, reason: "lost" },
          ]);
        }
        await Promise.race([
          space.session?.interrupt() ?? Promise.resolve(),
          Bun.sleep(1500),
        ]).catch(() => {});
        await space.close();
      }),
    );
  }
}
