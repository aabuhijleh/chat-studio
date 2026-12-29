import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { appendFile, open } from "node:fs/promises";
import { join } from "node:path";

import type { Processes } from "./instance/processes";
import type { Log } from "./log";
import { Refusal } from "./refusal";

export interface StartApp {
  chat: string;
  name: string;
  command: string;
  cwd: string;
  url: string;
  /** For an app that starts in the background and stays there after its command ends. */
  stopCommand: string | null;
  seconds: number;
}

interface Running extends Omit<StartApp, "chat" | "seconds"> {
  id: string;
  pid: number;
  logFile: string;
  chats: string[];
}

/** Whether an app answers at an address. Its own error page counts, but a proxy that has no app to show does not. */
export async function answers(url: string): Promise<boolean> {
  try {
    const { status, headers } = await fetch(url, {
      signal: AbortSignal.timeout(2500),
      redirect: "manual",
      tls: { rejectUnauthorized: false },
    });
    if (status >= 502 && status <= 504) return false;
    return !(headers.has("x-portless") && status === 404);
  } catch {
    return false;
  }
}

/** Apps that agents started. An app that was running already is used, and never stopped. */
export class Apps {
  readonly #running = new Map<string, Running>();
  readonly #folder: string;

  constructor(
    data: string,
    readonly processes: Processes,
    readonly log: Log,
  ) {
    this.#folder = join(data, "apps");
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
  }

  async start(app: StartApp, gate: () => Promise<void>): Promise<string> {
    const known = this.#running.get(app.url);
    if (known && (await answers(app.url))) {
      if (!known.chats.includes(app.chat)) known.chats.push(app.chat);
      return `${known.name} already runs at ${app.url}. Chat Studio started it earlier from ${known.cwd}.`;
    }
    if (known) await this.#stop(known);
    if (await answers(app.url))
      return `Something already runs at ${app.url}. Chat Studio did not start it, so it uses it and leaves it running. Check that it is the app from this worktree before you trust it.`;
    const id = crypto.randomUUID().slice(0, 8);
    const logFile = join(this.#folder, `${id}.log`);
    const child = this.processes.start(["/bin/sh", "-c", app.command], {
      role: "app",
      name: app.name,
      chat: app.chat,
      cwd: app.cwd,
      stdin: "ignore",
      stdout: "pipe",
    });
    const running: Running = {
      id,
      name: app.name,
      command: app.command,
      cwd: app.cwd,
      url: app.url,
      stopCommand: app.stopCommand,
      pid: child.pid,
      logFile,
      chats: [app.chat],
    };
    this.#running.set(app.url, running);
    this.#save(running);
    writeFileSync(logFile, "", { mode: 0o600 });
    for (const stream of [child.stdout, child.stderr])
      void (async () => {
        for await (const part of stream) await appendFile(logFile, part);
      })().catch(() => {});
    this.log.info("App starting", {
      name: app.name,
      url: app.url,
    });
    const deadline = Date.now() + Math.min(900, app.seconds) * 1000;
    try {
      for (;;) {
        await gate();
        if (await answers(app.url)) {
          this.log.info("App ready", { name: app.name, url: app.url });
          return `${app.name} is running at ${app.url}.`;
        }
        if (child.exitCode !== null && child.exitCode !== 0)
          throw new Refusal(
            `“${app.command}” ended with code ${child.exitCode}. Its last lines:\n${await this.tail(app.url)}`,
            "failed",
          );
        if (Date.now() > deadline)
          throw new Refusal(
            `${app.url} did not answer within ${app.seconds} seconds. The app's last lines:\n${await this.tail(app.url)}`,
            "failed",
          );
        await Bun.sleep(250);
      }
    } catch (error) {
      await this.#stop(running);
      throw error;
    }
  }

  async tail(url: string, lines = 40): Promise<string> {
    const app = this.#running.get(url);
    if (!app || !existsSync(app.logFile)) return "(nothing)";
    const file = await open(app.logFile);
    try {
      const { size } = await file.stat();
      const from = Math.max(0, size - 12_000);
      const { buffer, bytesRead } = await file.read(
        Buffer.alloc(size - from),
        0,
        size - from,
        from,
      );
      return (
        buffer
          .subarray(0, bytesRead)
          .toString()
          .split("\n")
          .slice(-lines)
          .join("\n")
          .trim() || "(nothing)"
      );
    } finally {
      await file.close();
    }
  }

  running(chat: string): { name: string; url: string }[] {
    return [...this.#running.values()].filter((app) =>
      app.chats.includes(chat),
    );
  }

  /** The chat no longer needs its apps. Each one stops when no chat needs it. */
  async release(chat: string) {
    for (const app of [...this.#running.values()]) {
      if (!app.chats.includes(chat)) continue;
      app.chats = app.chats.filter((each) => each !== chat);
      if (app.chats.length === 0) await this.#stop(app);
    }
  }

  async stopAll() {
    await Promise.all(
      [...this.#running.values()].map((app) => this.#stop(app)),
    );
  }

  /** Stops apps that a crashed server left behind. */
  async recover() {
    for (const name of readdirSync(this.#folder)) {
      if (!name.endsWith(".json")) continue;
      try {
        await this.#stop(
          JSON.parse(readFileSync(join(this.#folder, name), "utf8")) as Running,
        );
      } catch {
        rmSync(join(this.#folder, name), { force: true });
      }
    }
  }

  async #stop(app: Running) {
    if (this.#running.get(app.url)?.id === app.id)
      this.#running.delete(app.url);
    if (app.stopCommand && existsSync(app.cwd)) {
      const child = this.processes.start(["/bin/sh", "-c", app.stopCommand], {
        role: "app",
        name: `Stop ${app.name}`,
        cwd: app.cwd,
        stdin: "ignore",
        stdout: "ignore",
      });
      if (
        (await Promise.race([
          child.exited,
          Bun.sleep(30_000).then(() => null),
        ])) === null
      )
        await this.processes.stop(child.pid);
    }
    // After a restart the sweep already ended these by their saved identity. A bare number could be someone else by now.
    if (this.processes.owns(app.pid)) await this.processes.stop(app.pid);
    rmSync(join(this.#folder, `${app.id}.json`), { force: true });
    rmSync(app.logFile, { force: true });
    this.log.info("App stopped", { name: app.name, url: app.url });
  }

  #save(app: Running) {
    writeFileSync(join(this.#folder, `${app.id}.json`), JSON.stringify(app), {
      mode: 0o600,
    });
  }
}
