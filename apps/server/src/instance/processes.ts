import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import type { Process } from "@chat-studio/contracts";

import type { Log } from "../log";
import { fullPath, need } from "../os/resolver";

/** Read once: the server points its own programs at another folder later. */
const SYSTEM_TEMPORARY = realpathSync(tmpdir());

/** Set on everything we start. Children inherit it, so detached ones can be found again. */
export const MARK = "CHAT_STUDIO_OWNER";

export interface Row {
  pid: number;
  parent: number;
  group: number;
  /** Together with its id, this names one process for good. */
  started: string;
  cpu: number;
  bytes: number;
  command: string;
}

interface Entry {
  pid: number;
  started: string;
  /** The start of its command line. Together with the start time it says this is still the same process. */
  program: string;
  role: string;
  name: string;
  chat: string | null;
}

const LINE =
  /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+([\d.]+)\s+(\d+)\s+(.*)$/;

const LINUX = process.platform === "linux";

/**
 * When a process started, in the kernel's own count. On Linux the date from ps moves whenever the clock is set,
 * as it is after WSL or a laptop wakes, and then our own processes would look like other ones.
 */
const startOf = (pid: number, date: string) => {
  if (!LINUX) return date;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "latin1");
    // The second field is a name in brackets, and it can hold spaces and brackets.
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? date;
  } catch {
    return date;
  }
};

/** Every process on this computer. */
export async function processTable(): Promise<Row[]> {
  const text =
    await Bun.$`${need("ps")} -axww -o pid=,ppid=,pgid=,lstart=,%cpu=,rss=,command=`
      .env({ LC_ALL: "C", PATH: "/bin:/usr/bin" })
      .quiet()
      .text();
  return text.split("\n").flatMap((line) => {
    const match = LINE.exec(line);
    if (!match) return [];
    const [, pid, parent, group, started, cpu, rss, command] = match;
    return [
      {
        pid: Number(pid),
        parent: Number(parent),
        group: Number(group),
        started: startOf(Number(pid), started!),
        cpu: Number(cpu),
        bytes: Number(rss) * 1024,
        command: command!,
      },
    ];
  });
}

/** Processes that carry our mark. Only their ids leave this function: the rest of the line is their environment. */
async function marked(owner: string): Promise<Set<number>> {
  if (LINUX)
    return new Set(
      readdirSync("/proc")
        .filter((name) => /^\d+$/.test(name))
        .filter((pid) => {
          try {
            return readFileSync(`/proc/${pid}/environ`, "latin1")
              .split("\0")
              .includes(`${MARK}=${owner}`);
          } catch {
            // It ended just now, or it belongs to someone else.
            return false;
          }
        })
        .map(Number),
    );
  const text = await Bun.$`${need("ps")} -axEww -o pid=,command=`
    .env({ LC_ALL: "C", PATH: "/bin:/usr/bin" })
    .quiet()
    .nothrow()
    .text();
  const mark = new RegExp(
    `(^|\\s)${MARK}=${owner.replaceAll(/[^\w-]/g, "\\$&")}(\\s|$)`,
  );
  return new Set(
    text
      .split("\n")
      .flatMap((line) => (mark.test(line) ? [Number.parseInt(line, 10)] : [])),
  );
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};
const signal = (pid: number, name: NodeJS.Signals) => {
  try {
    process.kill(pid, name);
  } catch {
    // It is already gone, which is what we wanted.
  }
};

const withChildren = (table: Row[], roots: Iterable<number>): Set<number> => {
  const found = new Set(roots);
  const groups = new Set(
    table
      .filter((row) => found.has(row.pid) && row.group === row.pid)
      .map((row) => row.group),
  );
  for (let grew = true; grew;) {
    grew = false;
    for (const row of table) {
      if (
        found.has(row.pid) ||
        !(found.has(row.parent) || groups.has(row.group))
      )
        continue;
      found.add(row.pid);
      grew = true;
    }
  }
  return found;
};

/** Asks politely, waits, then insists. */
async function end(pids: number[], patience: number) {
  for (const pid of pids) signal(pid, "SIGTERM");
  const deadline = Date.now() + patience;
  while (Date.now() < deadline && pids.some(alive)) await Bun.sleep(25);
  for (const pid of pids.filter(alive)) signal(pid, "SIGKILL");
  const last = Date.now() + 1000;
  while (Date.now() < last && pids.some(alive)) await Bun.sleep(25);
}

export interface StartOptions {
  role: string;
  name: string;
  chat?: string | null;
  cwd?: string;
  env?: Record<string, string | undefined>;
}

/** The processes of one instance: what was started, for what, and how to end all of it. Saved, so a crash forgets nothing. */
export class Processes {
  readonly #folder: string;
  readonly #started = new Set<number>();
  /** For files that nobody needs after this start of the server. */
  readonly temporary: string;

  constructor(
    data: string,
    /** Unique for each start of the server, so a sweep never takes a newer server's processes. */
    readonly owner: string,
    readonly log: Log,
  ) {
    this.#folder = join(data, "processes");
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    // Browsers leave their folders behind when they are killed, so all of them go into one that we can remove.
    this.temporary = mkdtempSync(join(SYSTEM_TEMPORARY, "chat-studio-run-"));
    // Written before anything starts, so even a detached child whose parent is long gone can be traced.
    writeFileSync(join(this.#folder, `${owner}.owner`), this.temporary, {
      mode: 0o600,
    });
  }

  #owners(): string[] {
    return readdirSync(this.#folder).flatMap((name) =>
      name.endsWith(".owner") ? [name.slice(0, -6)] : [],
    );
  }

  env(
    extra: Record<string, string | undefined> = {},
  ): Record<string, string | undefined> {
    return {
      ...process.env,
      // Agents and apps use the usual place.
      TMPDIR: SYSTEM_TEMPORARY,
      PATH: fullPath(),
      ...extra,
      [MARK]: this.owner,
    };
  }

  /** Writes down a process that something else started for us, such as the agent or the browser. */
  async adopt(pid: number, options: StartOptions): Promise<() => void> {
    const row = (await processTable()).find((each) => each.pid === pid);
    if (!row) return () => {};
    const entry: Entry & { owner: string } = {
      pid,
      started: row.started,
      program: row.command.slice(0, 200),
      role: options.role,
      name: options.name,
      chat: options.chat ?? null,
      owner: this.owner,
    };
    const file = join(this.#folder, `${pid}.json`);
    writeFileSync(`${file}.new`, JSON.stringify(entry), { mode: 0o600 });
    renameSync(`${file}.new`, file);
    return () => {
      if (!alive(pid)) rmSync(file, { force: true });
    };
  }

  /** Starts a program in its own group, so its children can be ended with it. */
  start<
    const In extends "pipe" | "ignore",
    const Out extends "pipe" | "ignore",
  >(command: string[], options: StartOptions & { stdin: In; stdout: Out }) {
    const child = Bun.spawn(command, {
      cwd: options.cwd,
      env: this.env(options.env),
      stdin: options.stdin,
      stdout: options.stdout,
      stderr: "pipe",
      detached: true,
    });
    this.#started.add(child.pid);
    const forget = this.adopt(child.pid, options);
    void child.exited.then(async () => {
      (await forget)();
      // Its children may live on in its group, so it stays ours until they are ended too.
      if (options.role !== "app") this.#started.delete(child.pid);
    });
    return child;
  }

  /** Whether this server started the process, and it still is that process. */
  owns(pid: number): boolean {
    return this.#started.has(pid);
  }

  /** Ends one process and everything it started. */
  async stop(pid: number, patience = 3000) {
    const table = await processTable();
    const group = table
      .filter((row) => row.group === pid)
      .map((row) => row.pid);
    await end([...withChildren(table, [pid, ...group])], patience);
    this.#started.delete(pid);
    rmSync(join(this.#folder, `${pid}.json`), { force: true });
  }

  #entries(): (Entry & { owner: string })[] {
    if (!existsSync(this.#folder)) return [];
    return readdirSync(this.#folder).flatMap((name) => {
      if (!name.endsWith(".json")) return [];
      try {
        return [
          JSON.parse(
            readFileSync(join(this.#folder, name), "utf8"),
          ) as Entry & { owner: string },
        ];
      } catch {
        return [];
      }
    });
  }

  /**
   * Ends everything an instance started, and only that. `owners` are the server starts to clean up after.
   * A process id that now belongs to another program is left alone.
   */
  async sweep(all: boolean): Promise<{ name: string; pid: number }[]> {
    const entries = this.#entries().filter(
      (entry) => all || entry.owner !== this.owner,
    );
    const table = await processTable();
    const byPid = new Map(table.map((row) => [row.pid, row]));
    const ours = entries.filter((entry) => {
      const row = byPid.get(entry.pid);
      return (
        row?.started === entry.started && row.command.startsWith(entry.program)
      );
    });
    const owners = this.#owners().filter(
      (owner) => all || owner !== this.owner,
    );
    const roots = new Set(ours.map((entry) => entry.pid));
    for (const owner of owners)
      for (const pid of await marked(owner)) roots.add(pid);
    roots.delete(process.pid);
    const pids = [...withChildren(table, roots)].filter(
      (pid) => pid !== process.pid && pid > 1,
    );
    await end(pids, 2500);
    for (const entry of entries)
      rmSync(join(this.#folder, `${entry.pid}.json`), { force: true });
    for (const owner of owners) {
      const file = join(this.#folder, `${owner}.owner`);
      const folder = readFileSync(file, "utf8");
      // Only ever a folder that this class made.
      if (
        dirname(folder) === SYSTEM_TEMPORARY &&
        basename(folder).startsWith("chat-studio-run-")
      )
        rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
      rmSync(file, { force: true });
    }
    if (pids.length > 0)
      this.log.info("Ended leftover processes", {
        count: pids.length,
        names: ours.map((entry) => entry.name),
      });
    return pids.map((pid) => ({
      pid,
      name:
        ours.find((entry) => entry.pid === pid)?.name ??
        programOf(byPid.get(pid)),
    }));
  }

  /** What each part of this instance uses, with children counted in. */
  async usage(): Promise<Process[]> {
    const table = await processTable();
    const byPid = new Map(table.map((row) => [row.pid, row]));
    const entries = this.#entries().filter(
      (entry) =>
        entry.owner === this.owner &&
        byPid.get(entry.pid)?.started === entry.started,
    );
    const total = (pids: Set<number>) => {
      const rows = [...pids].flatMap((pid) => byPid.get(pid) ?? []);
      return {
        cpu: Math.round(rows.reduce((sum, row) => sum + row.cpu, 0) * 10) / 10,
        bytes: rows.reduce((sum, row) => sum + row.bytes, 0),
      };
    };
    const own = byPid.get(process.pid);
    return [
      {
        pid: process.pid,
        role: "server",
        name: "Chat Studio",
        chat: null,
        cpu: own?.cpu ?? 0,
        bytes: own?.bytes ?? 0,
      },
      ...entries.map((entry) => ({
        pid: entry.pid,
        role: entry.role,
        name: entry.name,
        chat: entry.chat,
        ...total(withChildren(table, [entry.pid])),
      })),
    ];
  }
}

const programOf = (row: Row | undefined) =>
  row?.command.split(" ")[0]?.split("/").at(-1) ?? "process";
