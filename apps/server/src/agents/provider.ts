import type { AgentChoice, Model, ProviderState } from "@chat-studio/contracts";
import type { Schema } from "effect";

export interface Picture {
  type: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  /** Base64. */
  data: string;
}

export interface ToolResult {
  ok: boolean;
  text: string;
  pictures?: Picture[];
}

/** A tool Chat Studio offers to any agent. Providers turn it into whatever their agent understands. */
export interface Tool<Input = unknown> {
  name: string;
  description: string;
  input: Schema.ConstraintDecoder<Input>;
  run(input: Input): Promise<ToolResult>;
}

export interface AgentMessage {
  text: string;
  pictures: Picture[];
}

/** Something the agent wants to do with its own tools, before it does it. */
export type Request =
  | { kind: "read"; path: string }
  | { kind: "write"; path: string }
  | { kind: "command"; command: string; cwd: string }
  | { kind: "fetch"; url: string }
  | { kind: "other"; name: string };
export type Verdict = { allow: true } | { allow: false; reason: string };

export type AgentEvent =
  /** How to come back to this conversation later. Only the provider can read it. */
  | { type: "resumable"; token: string }
  | { type: "words"; text: string }
  | { type: "said"; text: string }
  /** The agent uses one of its own tools. Chat Studio's tools report for themselves. */
  | { type: "tool.started"; id: string; label: string; detail: string }
  | { type: "tool.ended"; id: string; ok: boolean; note?: string }
  /** The agent has nothing left to do, and has read every message it was given. */
  | { type: "turn.ended" }
  /** The session is over and cannot be used again. “forgotten” means the token no longer leads to a conversation. */
  | { type: "failed"; message: string; forgotten?: boolean };

export interface StartOptions {
  cwd: string;
  /** Other folders it may use. */
  folders: string[];
  instructions: string;
  tools: Tool[];
  choice: AgentChoice;
  /** Asked before each of the agent's own tools. It may take as long as a person takes. */
  authorize(request: Request): Promise<Verdict>;
  env: Record<string, string | undefined>;
  /** Told about each process the provider starts, so all of them can be ended. */
  started: (pid: number, name: string) => void;
}

export interface AgentSession {
  /** One list of events for the whole session. It ends when the session is closed. */
  readonly events: AsyncIterable<AgentEvent>;
  /** False from the moment a message is handed over until everything it asked for is done. */
  readonly idle: boolean;
  /** Starts a turn. */
  send(message: AgentMessage): void;
  /** Adds to the turn that is going on. If that turn just ended, it starts the next one. */
  steer(message: AgentMessage): void;
  /** Ends the turn now. The session can still be used. */
  interrupt(): Promise<void>;
  configure(choice: AgentChoice): Promise<void>;
  close(): Promise<void>;
}

export interface Health {
  state: ProviderState;
  /** What a person can do about it. Null only when it is ready. */
  problem: string | null;
}
export const READY: Health = { state: "ready", problem: null };

/** What a sign-in may use while it goes on. */
export interface SignIn {
  env: Record<string, string | undefined>;
  /** Aborted when the person cancels. The sign-in then ends its programs and rejects. */
  signal: AbortSignal;
  /** Shows the page to sign in on. Nothing opens until the person asks for it. */
  show: (page: { url: string; takesCode: boolean }) => void;
  /** The code the person pastes, when the page takes one. */
  code: Promise<string>;
  started: (pid: number, name: string) => void;
}

/** Everything Chat Studio knows about an agent. To add one, add a folder and list it in registry.ts. */
export interface AgentProvider {
  readonly id: string;
  readonly name: string;
  readonly can: { steer: boolean; effort: boolean };
  /** Its maker's own install command, which also keeps it up to date. Shown to the person, and run by bash as it is. */
  readonly installs: string;
  /** Whether it can start. Looks again each time. */
  check(): Promise<Health>;
  models(): Promise<Model[]>;
  /** Resolves when the agent's own program has saved the sign-in. Chat Studio never sees or keeps it. */
  signIn(options: SignIn): Promise<void>;
  start(options: StartOptions): Promise<AgentSession>;
  resume(token: string, options: StartOptions): Promise<AgentSession>;
}

/** Loads something once. A failure is forgotten, so the next one who asks tries again. */
export function once<T>(load: () => Promise<T>) {
  let known: Promise<T> | null = null;
  const forget = () => {
    known = null;
  };
  return {
    forget,
    get: () =>
      (known ??= load().catch((error: unknown) => {
        forget();
        throw error;
      })),
  };
}

/** A list that one side fills and the other reads, in order. */
export class Mailbox<T> implements AsyncIterable<T> {
  #waiting: T[] = [];
  #wake: (() => void) | null = null;
  #closed = false;

  push(value: T) {
    if (this.#closed) return;
    this.#waiting.push(value);
    this.#wake?.();
  }
  close() {
    this.#closed = true;
    this.#wake?.();
  }
  get closed() {
    return this.#closed;
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<T, void> {
    for (;;) {
      while (this.#waiting.length > 0) yield this.#waiting.shift()!;
      if (this.#closed) return;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
      this.#wake = null;
    }
  }
}
