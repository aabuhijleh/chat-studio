import type { Schema } from "effect";

import type { Context } from "./context";

export interface Flag {
  name: string;
  /** Shown in help, such as “<id>”. A flag without one is on or off. */
  value?: string;
  summary: string;
  /** May be given more than once. */
  many?: boolean;
}

export interface Argument {
  name: string;
  summary: string;
  optional?: boolean;
  /** Takes everything that follows. */
  rest?: boolean;
}

export interface Input {
  args: Record<string, string>;
  flags: Record<string, string | boolean | string[] | undefined>;
}

/** One command. Help, the user docs and the agents' guide are all made from this. */
export interface Command<Output = unknown> {
  /** Its words, such as “chats list”. */
  name: string;
  summary: string;
  detail?: string;
  args?: Argument[];
  flags?: Flag[];
  examples: string[];
  /** Works while the app is closed. */
  offline?: boolean;
  /** The shape of its --json output. */
  output: Schema.Constraint;
  run(input: Input, context: Context): Promise<Output>;
  /** For a person. Left out when `run` already wrote everything, as for a stream. */
  show(output: Output, context: Context): string;
}

export const define = <Output>(command: Command<Output>): Command => command;

export const GLOBAL_FLAGS: Flag[] = [
  { name: "json", summary: "Print one JSON value and nothing else" },
  {
    name: "instance",
    value: "<name>",
    summary: "Use another worktree's instance. The one you are in if left out",
  },
  { name: "help", summary: "Show help for a command" },
];

/** What a program gets back besides the output. */
export const EXIT = {
  ok: 0,
  /** It was understood and did not work. */
  failed: 1,
  /** The command itself was wrong. */
  usage: 2,
  /** There is no such chat, video or instance. */
  missing: 3,
  /** The app is not running, and this needs it. */
  closed: 4,
  /** It needs a yes, and there is nobody to ask. */
  unconfirmed: 5,
} as const;

export class CliError extends Error {
  constructor(
    message: string,
    readonly exit: number,
    /** What to do next. */
    readonly hint?: string,
  ) {
    super(message);
  }
}
