import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import type { Instance } from "@chat-studio/contracts";

import app from "../../../../package.json" with { type: "json" };
import { APP_ROOT, PACKAGED } from "../os/resolver";
import { Refusal } from "../refusal";
import { processTable } from "./processes";

/** From the package.json of the repository, where release-please writes it. The build sets it in the package. */
export const VERSION = process.env.CHAT_STUDIO_VERSION ?? app.version;

/** Holds every instance's folder. Tests point it somewhere else. */
export const homeFolder = () =>
  process.env.CHAT_STUDIO_HOME ??
  (process.platform === "darwin"
    ? join(homedir(), "Library/Application Support/Chat Studio")
    : join(
        process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"),
        "chat-studio",
      ));

const slug = (name: string) =>
  name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")
    .slice(0, 40) || "copy";

export interface Identity {
  /** “main” for the main checkout, otherwise the worktree's name. */
  name: string;
  checkout: string;
  data: string;
  /** The name in its address, such as “feature.chat-studio.localhost”. */
  host: string;
  /** Where to look for a free port first. The same instance gets the same one each time. */
  port: number;
}

/** Git writes “gitdir: …/.git/worktrees/name” into the .git file of a linked worktree. */
const linkedWorktree = (checkout: string) => {
  const git = join(checkout, ".git");
  return (
    existsSync(git) &&
    statSync(git).isFile() &&
    /gitdir: .*\/worktrees\//.test(readFileSync(git, "utf8"))
  );
};

/** The checkout a folder is in, when it is one of Chat Studio's own. An installed copy always means the main data. */
export function checkoutAround(folder: string): string | null {
  if (PACKAGED) return null;
  for (let at = resolve(folder); ; at = dirname(at)) {
    const file = join(at, "package.json");
    if (existsSync(file)) {
      try {
        if (
          (JSON.parse(readFileSync(file, "utf8")) as { name?: string }).name ===
          "chat-studio"
        )
          return at;
      } catch {
        // Not a package file we can read, so not ours.
      }
    }
    if (dirname(at) === at) return null;
  }
}

export function identify({
  checkout = APP_ROOT,
  name,
  data,
  dev = false,
}: {
  checkout?: string;
  name?: string;
  data?: string;
  dev?: boolean;
} = {}): Identity {
  const home = homeFolder();
  const linked = linkedWorktree(checkout);
  let chosen =
    name ?? (linked ? slug(basename(checkout)) : dev ? "dev" : "main");
  if (chosen !== "main" && !/^[a-z0-9][a-z0-9-]{0,50}$/.test(chosen))
    throw new Refusal(
      "An instance name uses small letters, numbers and dashes.",
      "invalid",
    );
  // Two worktrees in different places can share a folder name. The second one gets a short mark.
  const known = readRecord(chosen);
  if (!name && linked && known && known.checkout !== checkout)
    chosen = `${chosen}-${createHash("sha256").update(checkout).digest("hex").slice(0, 4)}`;
  const main = chosen === "main";
  return {
    name: chosen,
    checkout,
    data: data
      ? resolve(data)
      : join(home, main ? "main" : `worktrees/${chosen}`),
    host: main ? "chat-studio.localhost" : `${chosen}.chat-studio.localhost`,
    port: main
      ? 4310
      : 4311 +
        (createHash("sha256").update(chosen).digest().readUInt16BE() % 600),
  };
}

interface Saved extends Instance {
  /** When the process started, as the system tells it. A reused process id has another one. */
  started: string;
}

const recordFile = (name: string) =>
  join(homeFolder(), "instances", `${name}.json`);

function readRecord(name: string): Saved | null {
  try {
    return JSON.parse(readFileSync(recordFile(name), "utf8")) as Saved;
  } catch {
    return null;
  }
}

const isRunning = (
  record: Saved,
  table: Awaited<ReturnType<typeof processTable>>,
) =>
  table.some((row) => row.pid === record.pid && row.started === record.started);

/** Every instance that ever started here, and whether it runs now. */
export async function instances(): Promise<
  { instance: Instance; running: boolean }[]
> {
  const folder = join(homeFolder(), "instances");
  if (!existsSync(folder)) return [];
  const table = await processTable();
  return readdirSync(folder)
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => readRecord(file.slice(0, -5)) ?? [])
    .map((record) => {
      const running = isRunning(record, table);
      const { started: _, ...instance } = record;
      return { instance, running };
    });
}

export async function runningInstance(name: string): Promise<Instance | null> {
  return (
    (await instances()).find(
      (each) => each.instance.name === name && each.running,
    )?.instance ?? null
  );
}

export async function saveRecord(instance: Instance) {
  const row = (await processTable()).find((each) => each.pid === process.pid);
  const file = recordFile(instance.name);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(
    `${file}.${process.pid}`,
    JSON.stringify(
      { ...instance, started: row?.started ?? "" } satisfies Saved,
      null,
      2,
    ),
    { mode: 0o600 },
  );
  renameSync(`${file}.${process.pid}`, file);
}

/** Says that an instance has ended. Its record stays, so the CLI still knows where its data is. */
export function markStopped(name: string, pid: number) {
  const record = readRecord(name);
  if (record?.pid !== pid) return;
  const file = recordFile(name);
  writeFileSync(
    `${file}.${pid}`,
    JSON.stringify({ ...record, pid: 0 }, null, 2),
    { mode: 0o600 },
  );
  renameSync(`${file}.${pid}`, file);
}

/**
 * One server per data folder. The system itself holds this lock for the process and lets go when it dies,
 * so there is never a stale one to clean up.
 */
export function lock(data: string): () => void {
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const held = new Database(join(data, "server.lock"), { create: true });
  try {
    held.run("pragma busy_timeout = 0");
    held.run("begin exclusive");
  } catch {
    held.close();
    throw new Refusal("Chat Studio already runs with this data folder.");
  }
  return () => held.close();
}
