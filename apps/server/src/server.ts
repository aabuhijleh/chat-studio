import { mkdirSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import {
  type Instance,
  type InstanceStatus,
  isSettingKey,
  type Settings,
  Settings as SettingsSchema,
} from "@chat-studio/contracts";
import { Context, Effect, Layer, Schema } from "effect";

import { findShortAddress } from "./address";
import { Agents } from "./agents/agents";
import type { AgentProvider } from "./agents/provider";
import { PROVIDERS } from "./agents/registry";
import { Apps } from "./apps";
import { Chats } from "./chat/chats";
import { type Http, serve } from "./http";
import {
  homeFolder,
  type Identity,
  instances,
  lock,
  markStopped,
  saveRecord,
  VERSION,
} from "./instance/instance";
import { Processes } from "./instance/processes";
import { Hub } from "./live";
import { type Log, LogFile } from "./log";
import { find, helpFor } from "./os/resolver";
import { System, type SystemShape } from "./os/system";
import { buildPage, pageServer } from "./page";
import { expand } from "./projects";
import { type Handlers, reads } from "./reads";
import { messageOf, Refusal } from "./refusal";
import { Storage } from "./storage";
import { Store } from "./store";
import { type UpdateOptions, Updates } from "./updates/updates";
import { Maker } from "./video/maker";
import { Renderer } from "./video/renderer";
import { Speaker } from "./voice";

export interface ServerOptions {
  identity: Identity;
  /** A port to use, or the identity's own if left out. */
  port?: number;
  /** Rebuilds the page as its files change. */
  dev?: boolean;
  providers?: readonly AgentProvider[];
  /** What stands in for the operating system. This Mac if left out. */
  system?: SystemShape;
  /** How long a quiet chat keeps its browser and agent, in milliseconds. */
  idle?: number;
  /** The command that reaches this instance's command line. */
  cli?: string;
  /** This server has a process to itself, so it may set things for the whole process. */
  alone?: boolean;
  /** Where to look for new versions, and what counts as this one. */
  updates?: UpdateOptions;
  /** Asks the program around the server to stop it. */
  stop(): void;
}

export class Options extends Context.Service<Options, ServerOptions>()(
  "chat-studio/Options",
) {}

/** The parts that must be there before anything else, and that go last: the lock, the log and the saved data. */
class Ground extends Context.Service<
  Ground,
  {
    logs: LogFile;
    log: Log;
    store: Store;
    storage: Storage;
    processes: Processes;
  }
>()("chat-studio/Ground") {
  static readonly layer = Layer.effect(
    Ground,
    Effect.gen(function* () {
      const { identity, alone } = yield* Options;
      // The first thing set up is the last to go: only then is it true that the instance has stopped.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => markStopped(identity.name, process.pid)),
      );
      yield* Effect.acquireRelease(
        Effect.try({
          try: () => lock(identity.data),
          catch: (error) => error as Error,
        }),
        (release) => Effect.sync(release),
      );
      const logs = new LogFile(join(identity.data, "logs"));
      const log = logs.logger();
      const store = yield* Effect.acquireRelease(
        Effect.sync(() => Store.open(identity.data)),
        (open) => Effect.sync(() => open.close()),
      );
      logs.prune(Number(store.settings().keepLogs));
      const processes = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new Processes(
              identity.data,
              `${identity.name}-${crypto.randomUUID()}`,
              log,
            ),
        ),
        // Whatever is still there after everything closed by itself.
        (all) => Effect.promise(() => all.sweep(true).catch(() => [])),
      );
      // Playwright asks the system where to put a browser's profile, so the answer has to be ours.
      if (alone) process.env.TMPDIR = processes.temporary;
      // A crash leaves browsers, agents and apps behind. End them before new ones start.
      yield* Effect.promise(() => processes.sweep(false));
      return {
        logs,
        log,
        store,
        storage: new Storage(store, join(identity.data, "chats"), log),
        processes,
      };
    }),
  );
}

class Work extends Context.Service<
  Work,
  {
    hub: Hub;
    chats: Chats;
    agents: Agents;
    apps: Apps;
    speaker: Speaker;
    renderer: Renderer;
    changeSettings: (change: Partial<Settings>) => void;
    settings: () => Settings;
    uploads: string;
    updates: Updates;
  }
>()("chat-studio/Work") {
  static readonly layer = Layer.effect(
    Work,
    Effect.gen(function* () {
      const {
        identity,
        providers = PROVIDERS,
        idle = 10 * 60_000,
        cli = "chat-studio",
        updates: updateOptions = {},
      } = yield* Options;
      const { store, storage, processes, log, logs } = yield* Ground;
      const system = yield* System;
      const hub = new Hub();
      let current = store.settings();
      const changeSettings = (change: Partial<Settings>) => {
        current = { ...current, ...change };
        store.setValue("settings", current);
        if (change.keepLogs) logs.prune(Number(change.keepLogs));
        hub.all({ type: "settings", settings: current });
        if (change.checkUpdates) updates.lookIfDue();
      };
      const updates = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new Updates(
              updateOptions,
              log,
              () => current.checkUpdates,
              () => hub.all({ type: "changed", what: "update" }),
            ),
        ),
        (all) => Effect.sync(() => all.close()),
      );
      const uploads = join(identity.data, "uploads");
      mkdirSync(uploads, { recursive: true, mode: 0o700 });
      const apps = yield* Effect.acquireRelease(
        Effect.sync(() => new Apps(identity.data, processes, log)),
        (all) => Effect.promise(() => all.stopAll().catch(() => {})),
      );
      yield* Effect.promise(() => apps.recover());
      const renderer = yield* Effect.acquireRelease(
        Effect.sync(() => new Renderer(processes, log)),
        (one) => Effect.promise(() => one.close().catch(() => {})),
      );
      const speaker = new Speaker(system);
      const agents = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new Agents(providers, processes, log, () =>
              hub.all({ type: "changed", what: "agents" }),
            ),
        ),
        (all) => Effect.sync(() => all.close()),
      );
      const chats = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new Chats({
              store,
              storage,
              apps,
              maker: new Maker(renderer, processes, log),
              speaker,
              processes,
              log,
              agents,
              output: hub,
              uploads,
              idle,
              cli,
              settings: () => current,
              changeSettings,
              notesChanged: () => hub.all({ type: "changed", what: "apps" }),
            }),
        ),
        (all) =>
          Effect.promise(() =>
            all.close().catch((error: unknown) =>
              log.error("Chats did not close well", {
                error: messageOf(error),
              }),
            ),
          ),
      );
      yield* Effect.promise(() => chats.recover());
      yield* Effect.promise(() => forgetOldUploads(uploads));
      void storage.recover(() => hub.all({ type: "changed", what: "storage" }));
      return {
        hub,
        chats,
        agents,
        apps,
        speaker,
        renderer,
        changeSettings,
        settings: () => current,
        uploads,
        updates,
      };
    }),
  );
}

/** Files that were added to a message nobody sent. */
async function forgetOldUploads(folder: string) {
  for (const name of await readdir(folder)) {
    const path = join(folder, name);
    if (Date.now() - (await stat(path)).mtimeMs > 7 * 86_400_000)
      await rm(path, { recursive: true, force: true });
  }
}

const readSetting = Object.fromEntries(
  Object.entries(SettingsSchema.fields).map(([key, field]) => [
    key,
    Schema.decodeUnknownSync(field as Schema.ConstraintDecoder<unknown>),
  ]),
);

/** A running server. It answers from the moment this exists, and is gone when its scope closes. */
export class Server extends Context.Service<
  Server,
  {
    instance: Instance;
    /** Resolves when it is known whether there is a shorter address, or after a second. */
    named: Promise<unknown>;
    http: Http;
    chats: Chats;
    log: Log;
  }
>()("chat-studio/Server") {
  static readonly layer = Layer.effect(
    Server,
    Effect.gen(function* () {
      const options = yield* Options;
      const { identity } = options;
      const { store, storage, processes, log, logs } = yield* Ground;
      const {
        hub,
        chats,
        agents,
        speaker,
        changeSettings,
        settings,
        uploads,
        updates,
      } = yield* Work;
      const system = yield* System;
      let instance!: Instance;
      let named: Promise<unknown> = Promise.resolve();
      const status = async (): Promise<InstanceStatus> => {
        // Whoever asks right after the start is about to open the address.
        await named;
        return {
          ...instance,
          running: true,
          working: chats.working,
          processes: await processes.usage(),
        };
      };

      const handlers: Handlers = {
        ...reads({ store, storage, logs: logs.folder }),
        "app.status": status,
        "app.instances": async () =>
          Promise.all(
            (await instances()).map(async (each) =>
              each.instance.name === instance.name
                ? status()
                : {
                    ...each.instance,
                    running: each.running,
                    working: 0,
                    processes: [],
                  },
            ),
          ),
        "app.update": ({ refresh }) => updates.status(refresh),
        "app.stop": () => {
          // Answer first, so the one who asked knows it was heard.
          setTimeout(() => options.stop(), 50);
          return {};
        },
        "app.needs": () => [
          {
            id: "chrome",
            name: "Google Chrome",
            found: find("chrome") !== null,
            help: helpFor("chrome"),
          },
          {
            id: "ffmpeg",
            name: "ffmpeg",
            found: find("ffmpeg") !== null && find("ffprobe") !== null,
            help: helpFor("ffmpeg"),
          },
        ],
        "agents.list": ({ refresh }) => agents.list(refresh),
        "agents.install": ({ id }) => {
          agents.install(id);
          return {};
        },
        "agents.signIn": ({ id }) => {
          agents.signIn(id);
          return {};
        },
        "agents.code": ({ id, code }) => {
          agents.code(id, code);
          return {};
        },
        "agents.cancel": ({ id }) => {
          agents.cancel(id);
          return {};
        },
        "chats.create": async (input) => ({ chat: await chats.create(input) }),
        "chats.send": async (input) => {
          await chats.send(input);
          return {};
        },
        "chats.do": (input) => {
          chats.do(input);
          return {};
        },
        "chats.answer": (input) => {
          chats.answer(input);
          return {};
        },
        "chats.unqueue": (input) => {
          chats.unqueue(input);
          return {};
        },
        "chats.edit": async (input) => {
          await chats.edit(input);
          return {};
        },
        "chats.place": ({ chat, worktree }) => chats.place(chat, worktree),
        "chats.undoStyle": ({ chat, item }) => {
          chats.undoStyle(chat, item);
          return {};
        },
        "chats.delete": async ({ chat }) => ({
          bytes: await chats.delete(chat),
        }),
        "settings.get": settings,
        "settings.set": ({ change }) => {
          const next: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(change)) {
            if (!isSettingKey(key))
              throw new Refusal(
                `There is no setting called ${key}.`,
                "invalid",
              );
            try {
              next[key] = readSetting[key]!(value);
            } catch (error) {
              throw new Refusal(
                `That value does not fit ${key}. ${messageOf(error).split("\n")[0]}`,
                "invalid",
              );
            }
          }
          changeSettings(next);
          return settings();
        },
        "apps.forget": ({ id }) => {
          store.removeNote(id);
          hub.all({ type: "changed", what: "apps" });
          return {};
        },
        "storage.move": async ({ to, bring }) => {
          if (chats.working > 0)
            throw new Refusal(
              "An agent is working. Wait until it is done, or stop it, then change the folder.",
            );
          await storage.change(expand(to), bring, () =>
            hub.all({ type: "changed", what: "storage" }),
          );
          return {};
        },
        "os.open": async ({ what, chat, video, version }) => {
          if (what === "video") {
            if (!chat || !video || !version)
              throw new Refusal("Say which video to show.", "invalid");
            await system.reveal(
              join(
                storage.chatFolder(chat),
                "videos",
                video.replaceAll(/[^a-z0-9-]/g, ""),
                `v${version}`,
                "video.mp4",
              ),
            );
          } else {
            if (what === "storage") storage.prepare();
            await system.reveal(what === "logs" ? logs.folder : storage.folder);
          }
          return {};
        },
        "os.chooseFolder": async () => ({
          path: await system.chooseFolder(
            "Choose where Chat Studio keeps your videos",
          ),
        }),
        "login.status": () => system.login.status(),
        "login.set": async ({ on }) => {
          await system.login.set(on);
          hub.all({ type: "changed", what: "login" });
          return {};
        },
        "voice.status": () => speaker.status(),
        "voice.setKey": async ({ key }) => {
          await speaker.setKey(key);
          hub.all({ type: "changed", what: "voice" });
          return {};
        },
      };

      const page = yield* Effect.promise(async () =>
        options.dev
          ? (await import("@chat-studio/web/page")).default
          : pageServer(await buildPage(join(homeFolder(), "page"))),
      );
      const http = yield* Effect.acquireRelease(
        Effect.try({
          try: () =>
            serve({
              port: options.port ?? identity.port,
              search: options.port === undefined,
              names: [identity.host],
              handlers,
              chats,
              hub,
              storage,
              uploads,
              page,
              dev: options.dev ?? false,
              log,
              hello: (viewer) =>
                viewer.tell({
                  type: "hello",
                  instance,
                  chats: store.summaries(),
                  settings: settings(),
                }),
            }),
          catch: (error) => error as Error,
        }),
        ({ server }) => Effect.promise(() => server.stop(true)),
      );
      const local = `http://${identity.host}:${http.port}`;
      instance = {
        name: identity.name,
        checkout: identity.checkout,
        data: identity.data,
        url: local,
        local,
        pid: process.pid,
        startedAt: Date.now(),
        version: VERSION,
      };
      yield* Effect.promise(() => saveRecord(instance));
      // A nicer address is worth having, but not worth waiting for.
      const closing = new AbortController();
      const nicer = findShortAddress(
        identity.host,
        http.port,
        log,
        closing.signal,
      ).then(async (short) => {
        if (!short) return null;
        http.trust(short.host);
        instance = { ...instance, url: short.url };
        await saveRecord(instance);
        return short;
      });
      named = Promise.race([nicer.catch(() => null), Bun.sleep(1000)]);
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          closing.abort();
          await (await nicer.catch(() => null))?.remove();
        }),
      );
      log.info("Server ready", {
        url: local,
        version: VERSION,
        data: identity.data,
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => log.info("Server closing")),
      );
      return {
        get instance() {
          return instance;
        },
        named,
        http,
        chats,
        log,
      };
    }),
  );
}

/** Builds a server. Everything it opened is closed again, in the opposite order, when the scope ends. */
export const makeServer = (options: ServerOptions) =>
  Layer.build(
    Server.layer.pipe(
      Layer.provide(Work.layer),
      Layer.provide(Ground.layer),
      Layer.provide(
        options.system ? Layer.succeed(System, options.system) : System.layer,
      ),
      Layer.provide(Layer.succeed(Options, options)),
    ),
  );
