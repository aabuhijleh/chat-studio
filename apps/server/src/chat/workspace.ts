import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type {
  ChatEvent,
  ChatState,
  Live,
  LiveWindow,
  Message,
  Pointer,
  Settings,
} from "@chat-studio/contracts";

import type { AgentSession } from "../agents/provider";
import type { Apps } from "../apps";
import { Chrome } from "../browser/chrome";
import { Hand } from "../browser/hand";
import type { Processes } from "../instance/processes";
import type { Log } from "../log";
import type { Storage } from "../storage";
import type { Store } from "../store";
import type { Maker } from "../video/maker";
import type { Speaker } from "../voice";

/** Thrown where the agent waits, when its run is over. Nothing after it happens. */
export class Stopped extends Error {
  constructor() {
    super("The run is over.");
  }
}

/** One stretch of the agent's work, from your message until it is done. */
export class Run {
  readonly abort = new AbortController();
  /** The provider said it is done. The run ends when you do not hold it any more. */
  turnOver = false;
  /** Set once the agent may work, after waiting for its turn. */
  admitted = false;

  constructor(readonly id: string) {}
  get over() {
    return this.abort.signal.aborted;
  }
}

/** What a chat needs from the rest of the server. */
export interface Services {
  store: Store;
  storage: Storage;
  apps: Apps;
  maker: Maker;
  speaker: Speaker;
  processes: Processes;
  log: Log;
  settings(): Settings;
  changeSettings(change: Partial<Settings>): void;
  notesChanged(): void;
  /** How the agent calls our own command line. */
  cli: string;
}

/** A place among the agents that work at the same time. One that waits for you gives its place to another. */
export interface Places {
  take(run: Run): Promise<void>;
  leave(run: Run): void;
}

export interface ChatOutput {
  live(live: Live): void;
  windows(windows: LiveWindow[]): void;
  pointer(pointer: Pointer): void;
}

/** What stays between runs of one chat: its browser, its agent session and what you allowed. */
export class Workspace {
  run: Run | null = null;
  session: AgentSession | null = null;
  closing: Promise<void> = Promise.resolve();
  chrome: Chrome | null = null;
  readonly allowed = new Set<string>();
  /** What you did while you had control, for the agent to read. */
  readonly doings: string[] = [];
  /** The browser died since the agent last heard from us. */
  lostBrowser = false;
  readonly answers = new Map<string, (answer: string) => void>();
  /**
   * Messages that are saved in the chat but not handed to the agent yet, oldest first.
   * A run does not end while one is here. What you stopped before it was read goes along with your next message.
   */
  readonly unread: Message[] = [];
  handing = false;
  /** What you wrote while the agent worked. If you stop it, nobody knows whether it read these, so it hears them again. */
  steered: string[] = [];
  missed: string[] = [];
  /** The agent has its first message, so the next ones can go straight to it. */
  ready = false;
  live: Live = { text: "", job: null, waiting: false };
  lastUsed = Date.now();
  readonly log: Log;
  #starting: Promise<Chrome> | null = null;
  #waiters = new Set<() => void>();

  constructor(
    readonly id: string,
    readonly services: Services,
    readonly chat: () => ChatState,
    readonly commit: (...events: ChatEvent[]) => void,
    readonly output: ChatOutput,
    readonly places: Places,
  ) {
    this.log = services.log.for(id);
  }

  async folder(...inside: string[]): Promise<string> {
    const folder = join(await this.services.storage.use(this.id), ...inside);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    return folder;
  }

  /** Called whenever the chat changes, so everyone at the gate looks again. */
  changed() {
    for (const wake of [...this.#waiters]) wake();
  }

  /** Lets the agent through, unless you hold it. Throws when the run is over. */
  async gate(run: Run | null = this.run): Promise<void> {
    for (;;) {
      if (!run || run.over || this.run !== run) throw new Stopped();
      if (this.chat().hold === "none") {
        if (!run.admitted) await this.places.take(run);
        if (this.chat().hold === "none") return;
        continue;
      }
      this.places.leave(run);
      await new Promise<void>((resolve) => {
        const wake = () => {
          this.#waiters.delete(wake);
          resolve();
        };
        this.#waiters.add(wake);
      });
    }
  }

  setLive(change: Partial<Live>) {
    this.live = { ...this.live, ...change };
    this.output.live(this.live);
  }

  /** The browser, started now if it is not there. */
  async browser(): Promise<Chrome> {
    if (this.chrome) return this.chrome;
    this.#starting ??= (async () => {
      const folder = await this.folder("browser");
      const chrome = await Chrome.start({
        stateFile: join(folder, "state.json"),
        processes: this.services.processes,
        chat: this.id,
        log: this.log,
        allowed: this.allowed,
        events: {
          windows: () => this.output.windows(this.chrome?.list() ?? []),
          lost: () => {
            this.log.warn("The browser closed by itself");
            this.chrome = null;
            this.lostBrowser = true;
            this.output.windows([]);
          },
        },
      });
      this.chrome = chrome;
      return chrome;
    })().finally(() => {
      this.#starting = null;
    });
    return this.#starting;
  }

  async hand(): Promise<Hand> {
    const run = this.run;
    return new Hand(await this.browser(), {
      gate: () => this.gate(run),
      pointer: (pointer) => this.output.pointer(pointer),
    });
  }

  async closeBrowser() {
    await this.#starting?.catch(() => {});
    const { chrome } = this;
    this.chrome = null;
    await chrome?.close();
    this.output.windows([]);
  }

  /**
   * Lets go of the agent's session at once, so nothing it still says or does reaches the chat.
   * A new run waits until it is really closed: two sessions must not write to one conversation.
   */
  closeSession(interrupt = false): Promise<void> {
    const { session } = this;
    if (!session) return this.closing;
    this.session = null;
    const before = this.closing;
    this.closing = (async () => {
      await before;
      if (interrupt) await session.interrupt().catch(() => {});
      await session.close();
    })().catch((error: unknown) =>
      this.log.warn("A session did not close well", { error: String(error) }),
    );
    return this.closing;
  }

  async close() {
    this.run?.abort.abort();
    this.changed();
    await Promise.all([this.closeSession(), this.closeBrowser()]);
    await this.services.apps.release(this.id);
  }

  async clearBrowserData() {
    const file = join(await this.folder("browser"), "state.json");
    if (existsSync(file)) await rm(file);
  }
}
