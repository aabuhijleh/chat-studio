import type { AgentChoice } from "@chat-studio/contracts";

import {
  type AgentEvent,
  type AgentMessage,
  type AgentProvider,
  type AgentSession,
  type Health,
  Mailbox,
  READY,
  type SignIn,
  type StartOptions,
} from "../src/agents/provider";

/** Thrown by a script that acts as if its agent lost the conversation. */
export class Forgotten extends Error {}

/** What the script tells the agent to do. Each function is one turn. */
export interface Stage {
  options: StartOptions;
  /** What earlier turns of this conversation were told, oldest first. */
  heard: string[];
  say(text: string): void;
  use(tool: string, input?: unknown): Promise<{ ok: boolean; text: string }>;
  ownTool(label: string, run?: () => Promise<boolean>): Promise<void>;
  signal: AbortSignal;
}
export type Script = (message: AgentMessage, stage: Stage) => Promise<void>;

/** An agent for tests that follows a script. It supports less than a real one: no steering and no effort levels. */
export function scripted(
  script: Script,
  /** Tests of timing need an agent that can be steered, or one that takes long to stop. */
  {
    steer = false,
    slowStop = 0,
    id = "scripted",
    name = "Scripted",
    /** For tests of setting up: how it is installed, how it is now, and what its sign-in does. */
    installs = "true",
    health = (): Health => READY,
    signIn = async (_: SignIn): Promise<void> => {},
  } = {},
): AgentProvider & { sessions: () => number } {
  const memory = new Map<string, string[]>();
  let open = 0;
  const begin = (token: string, options: StartOptions): AgentSession => {
    open++;
    const events = new Mailbox<AgentEvent>();
    const heard = memory.get(token) ?? [];
    memory.set(token, heard);
    events.push({ type: "resumable", token });
    let turn: { abort: AbortController; done: Promise<void> } | null = null;
    let closed = false;
    const waiting: AgentMessage[] = [];
    const run = (message: AgentMessage) => {
      if (turn) throw new Error("This agent takes one message at a time.");
      const abort = new AbortController();
      const live = () => !abort.signal.aborted && !closed;
      const stage: Stage = {
        options,
        heard,
        signal: abort.signal,
        say: (text) => live() && events.push({ type: "said", text }),
        async use(name, input = {}) {
          const tool = options.tools.find((each) => each.name === name);
          if (!tool) throw new Error(`There is no tool called ${name}.`);
          return tool.run(input);
        },
        async ownTool(label, work = async () => true) {
          const id = crypto.randomUUID();
          const verdict = await options.authorize({
            kind: "command",
            command: label,
            cwd: options.cwd,
          });
          if (!live()) return;
          events.push({ type: "tool.started", id, label, detail: label });
          const ok = verdict.allow && (await work());
          if (live())
            events.push({
              type: "tool.ended",
              id,
              ok,
              ...(!verdict.allow && { note: verdict.reason }),
            });
        },
      };
      const stopped = new Promise<void>((resolve) =>
        abort.signal.addEventListener("abort", () => resolve()),
      );
      const done = (async () => {
        try {
          await Promise.race([script(message, stage), stopped]);
        } catch (error) {
          if (live())
            events.push({
              type: "failed",
              message: String(error),
              forgotten: error instanceof Forgotten,
            });
        }
        heard.push(message.text);
        turn = null;
        const next = waiting.shift();
        if (next && live()) run(next);
        else if (!closed) events.push({ type: "turn.ended" });
      })();
      turn = { abort, done };
    };
    return {
      events,
      get idle() {
        return turn === null;
      },
      send: run,
      steer: (message) => (turn ? void waiting.push(message) : run(message)),
      async interrupt() {
        await Bun.sleep(slowStop);
        turn?.abort.abort();
        await turn?.done;
      },
      async configure(_: AgentChoice) {},
      async close() {
        if (closed) return;
        closed = true;
        open--;
        turn?.abort.abort();
        events.close();
      },
    };
  };
  return {
    id,
    name,
    installs,
    can: { steer, effort: false },
    sessions: () => open,
    check: async () => health(),
    signIn,
    models: async () => [
      { id: "only", name: "Only", detail: "The one model it has", efforts: [] },
    ],
    start: async (options) => begin(crypto.randomUUID(), options),
    resume: async (token, options) => begin(token, options),
  };
}
