import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  API,
  blankChat,
  type ChatState,
  createClient,
  evolve,
  type Method,
  type SavedEvent,
  type Settings,
  type ToPage,
  turnOf,
  type Turn,
} from "@chat-studio/contracts";
import { Context, Effect, Exit, Schema, Scope } from "effect";

import type { AgentProvider } from "../src/agents/provider";
import type { SystemShape } from "../src/os/system";
import { makeServer, Server } from "../src/server";
import type { UpdateOptions } from "../src/updates/updates";
import { scratch } from "./kit";

export interface Studio {
  call: ReturnType<typeof createClient>;
  base: string;
  data: string;
  state(chat: string): Promise<ChatState>;
  events(chat: string): Promise<readonly SavedEvent[]>;
  until(
    chat: string,
    test: Turn | ((state: ChatState) => boolean),
    seconds?: number,
  ): Promise<ChatState>;
  /** An open page, as the browser has it. */
  page(): Promise<{
    socket: WebSocket;
    heard: ToPage[];
    frames: { window: string; bytes: number }[];
    send(message: unknown): void;
  }>;
  stop(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

// The built page and the list of instances are shared by every server here, so they outlive each of them.
const HOME = mkdtempSync(join(tmpdir(), "chat-studio-home-"));
process.on("exit", () => rmSync(HOME, { recursive: true, force: true }));

/** A whole server in this process, on a free port, with its own data. */
export async function studio(
  providers: AgentProvider[],
  options: {
    data?: string;
    settings?: Partial<Settings>;
    idle?: number;
    system?: SystemShape;
    updates?: UpdateOptions;
    /** Where instances are listed. Shared by the tests if left out. */
    home?: string;
  } = {},
): Promise<Studio> {
  process.env.CHAT_STUDIO_PORTLESS = "off";
  process.env.CHAT_STUDIO_HOME = options.home ?? HOME;
  const own = scratch();
  const data = options.data ?? join(own.path, "data");
  const scope = Effect.runSync(Scope.make());
  const name = `t-${crypto.randomUUID().slice(0, 8)}`;
  const context = await Effect.runPromise(
    makeServer({
      identity: {
        name,
        checkout: "/",
        data,
        host: `${name}.localhost`,
        port: 0,
      },
      port: 0,
      providers,
      stop() {},
      ...(options.idle && { idle: options.idle }),
      ...(options.system && { system: options.system }),
      ...(options.updates && { updates: options.updates }),
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  const { http } = Context.get(context, Server);
  const base = `http://127.0.0.1:${http.port}`;
  const ask = createClient(base);
  // Every answer in every test must have the shape the API promises, not only the parts a test looks at.
  const call = (async (method: Method, ...rest: [never]) => {
    const value: unknown = await ask(method, ...rest);
    const shape = API[method].output as Schema.ConstraintDecoder<unknown>;
    try {
      Schema.decodeUnknownSync(shape)(value);
    } catch (error) {
      throw new Error(
        `Something went wrong: ${method} broke its promise. ${String(error)}`,
        { cause: error },
      );
    }
    return value;
  }) as typeof ask;
  if (options.settings)
    await call("settings.set", { change: options.settings });
  const events = (chat: string) => call("chats.log", { chat });
  const state = async (chat: string) =>
    (await events(chat)).reduce(evolve, blankChat(chat));
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await Effect.runPromise(Scope.close(scope, Exit.void));
  };
  return {
    call,
    base,
    data,
    state,
    events,
    async until(chat, test, seconds = 20) {
      const deadline = Date.now() + seconds * 1000;
      for (;;) {
        const now = await state(chat);
        if (typeof test === "string" ? turnOf(now) === test : test(now))
          return now;
        if (Date.now() > deadline)
          throw new Error(
            `Waited ${seconds} s. The chat is at “${turnOf(now)}”: ${JSON.stringify(now.items.at(-1))}`,
          );
        await Bun.sleep(20);
      }
    },
    async page() {
      const socket = new WebSocket(`${base.replace("http", "ws")}/api/live`);
      socket.binaryType = "arraybuffer";
      const heard: ToPage[] = [];
      const frames: { window: string; bytes: number }[] = [];
      const send = (message: unknown) => socket.send(JSON.stringify(message));
      socket.onmessage = ({ data }) => {
        if (typeof data === "string")
          return void heard.push(JSON.parse(data) as ToPage);
        const bytes = new Uint8Array(data as ArrayBuffer);
        const window = new TextDecoder().decode(
          bytes.subarray(5, 5 + bytes[0]!),
        );
        frames.push({ window, bytes: bytes.length });
        send({ type: "drawn", window });
      };
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      return { socket, heard, frames, send };
    },
    stop,
    async [Symbol.asyncDispose]() {
      await stop();
      await own[Symbol.asyncDispose]();
    },
  };
}
