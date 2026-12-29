import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type {
  AppNotes,
  InputOf,
  Method,
  OutputOf,
  VideoFile,
} from "@chat-studio/contracts";

import { readLog } from "./log";
import { findPaths, findProject, shorten } from "./projects";
import { Refusal } from "./refusal";
import type { Storage } from "./storage";
import type { Store } from "./store";

export type Handler<M extends Method> = (
  input: InputOf<M>,
) => Promise<OutputOf<M>> | OutputOf<M>;
export type Handlers<M extends Method = Method> = { [K in M]: Handler<K> };

export type OfflineMethod =
  | "app.log"
  | "chats.list"
  | "chats.log"
  | "chats.size"
  | "videos.list"
  | "settings.get"
  | "apps.list"
  | "projects.find"
  | "paths.find"
  | "storage.get";

/** Everything that can be read straight from the data folder. The server uses these, and so does the CLI while the app is closed. */
export function reads({
  store,
  storage,
  logs,
}: {
  store: Store;
  storage: Storage;
  logs: string;
}): Handlers<OfflineMethod> {
  const eventsOf = (chat: string, after = 0) => {
    const events = store.events(chat, after);
    if (events.length === 0 && after === 0)
      throw new Refusal("That chat does not exist.", "missing");
    return events;
  };
  return {
    "app.log": (input) => readLog(logs, input),
    "chats.list": (input) => store.summaries(input),
    "chats.log": ({ chat, after }) => eventsOf(chat, after),
    "chats.size"({ chat }) {
      const state = store.chat(chat);
      if (!state) throw new Refusal("That chat does not exist.", "missing");
      return storage.sizeOfChat(state);
    },
    "videos.list"({ chat }) {
      const chats = store
        .summaries()
        .filter(
          (summary) =>
            summary.videos.length > 0 && (!chat || summary.id === chat),
        );
      return chats
        .flatMap((summary) => {
          const folder = storage.chatFolder(summary.id);
          const made = store
            .events(summary.id)
            .flatMap(({ at, event }) =>
              event.type === "video.made" ? [{ at, video: event.video }] : [],
            );
          return made.map(({ at, video }): VideoFile => {
            const here = join(folder, "videos", video.id, `v${video.version}`);
            return {
              ...video,
              chat: summary.id,
              chatTitle: summary.title,
              project: summary.place?.project ?? null,
              newest: !made.some(
                (other) =>
                  other.video.id === video.id &&
                  other.video.version > video.version,
              ),
              file: join(here, "video.mp4"),
              edit: join(here, "edit.json"),
              footage: footageOf(join(here, "edit.json")).map((take) =>
                join(folder, "footage", take),
              ),
              madeAt: at,
            };
          });
        })
        .sort((a, b) => b.madeAt - a.madeAt);
    },
    "settings.get": () => store.settings(),
    "apps.list"() {
      const apps = new Map<
        string,
        AppNotes & { notes: { id: string; text: string; at: number }[] }
      >();
      for (const { id, project, name, text, at } of store.notes()) {
        const app = apps.get(project) ?? { project, name, notes: [] };
        app.notes.push({ id, text, at });
        apps.set(project, app);
      }
      return [...apps.values()];
    },
    async "projects.find"({ path }) {
      const project = await findProject(path);
      if (!project) return null;
      const { here: _, ...rest } = project;
      return {
        ...rest,
        path: shorten(rest.path),
        worktrees: rest.worktrees.map((each) => ({
          ...each,
          path: shorten(each.path),
        })),
      };
    },
    "paths.find"({ query }) {
      const known = [
        ...new Set(
          store
            .summaries()
            .flatMap(({ place }) => (place ? [place.project] : [])),
        ),
      ].slice(0, 12);
      return findPaths(query, known);
    },
    "storage.get": () => storage.view(),
  };
}

const footageOf = (edit: string): string[] => {
  if (!existsSync(edit)) return [];
  try {
    const { shots = [] } = JSON.parse(readFileSync(edit, "utf8")) as {
      shots?: { take: string }[];
    };
    return [...new Set(shots.map(({ take }) => take))];
  } catch {
    return [];
  }
};
