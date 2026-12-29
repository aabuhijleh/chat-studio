import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { VERSION } from "../../instance/instance";
import { need } from "../../os/resolver";
import { Refusal } from "../../refusal";

interface Line {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message: string };
}

export interface Listener {
  hear?(method: string, params: never): void;
  /** Codex asks something, and waits for what this returns. */
  answer?(method: string, params: never): Promise<object>;
}

/** Talks to one “codex app-server”, line by line. */
export class AppServer {
  readonly #child;
  readonly #waiting = new Map<
    number,
    { resolve: (value: never) => void; reject: (error: Error) => void }
  >();
  #count = 0;
  /** Resolves when the program is gone, whoever ended it. */
  readonly ended: Promise<void>;

  private constructor(
    env: Record<string, string | undefined>,
    readonly listener: Listener,
    cwd?: string,
  ) {
    this.#child = spawn(need("codex"), ["app-server"], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "ignore"],
      detached: true,
    });
    // A write to a program that just ended. “ended” says so too.
    this.#child.stdin.on("error", () => {});
    this.ended = new Promise((resolve) => {
      const over = () => {
        for (const { reject } of this.#waiting.values())
          reject(new Refusal("Codex closed without saying why.", "failed"));
        this.#waiting.clear();
        resolve();
      };
      this.#child.on("error", over);
      this.#child.on("close", over);
    });
    createInterface({ input: this.#child.stdout }).on("line", (text) => {
      let line: Line;
      try {
        line = JSON.parse(text) as Line;
      } catch {
        return;
      }
      void this.#read(line);
    });
  }

  static async start(options: {
    env: Record<string, string | undefined>;
    cwd?: string;
    listener?: Listener;
    started?: (pid: number, name: string) => void;
  }): Promise<AppServer> {
    const server = new AppServer(
      options.env,
      options.listener ?? {},
      options.cwd,
    );
    const { pid } = server.#child;
    if (pid) options.started?.(pid, "Codex");
    try {
      await server.request("initialize", {
        clientInfo: {
          name: "chat-studio",
          title: "Chat Studio",
          version: VERSION,
        },
        capabilities: { experimentalApi: true, requestAttestation: false },
      });
    } catch (error) {
      server.close();
      throw error;
    }
    server.#write({ method: "initialized" });
    return server;
  }

  async #read({ id, method, params, result, error }: Line) {
    if (method === undefined) {
      const waiting = this.#waiting.get(id as number);
      this.#waiting.delete(id as number);
      if (error) waiting?.reject(new Refusal(error.message, "failed"));
      else waiting?.resolve(result as never);
    } else if (id === undefined) this.listener.hear?.(method, params as never);
    else
      try {
        if (!this.listener.answer) throw new Error("Nobody is here to answer.");
        const answer = await this.listener.answer(method, params as never);
        this.#write({ id, result: answer });
      } catch (problem) {
        this.#write({ id, error: { code: -32601, message: String(problem) } });
      }
  }

  #write(line: object) {
    if (this.#child.stdin.writable)
      this.#child.stdin.write(`${JSON.stringify(line)}\n`);
  }

  request<Result>(method: string, params: object): Promise<Result> {
    const id = ++this.#count;
    return new Promise<Result>((resolve, reject) => {
      if (!this.#child.stdin.writable)
        return reject(new Refusal("Codex is closed.", "failed"));
      this.#waiting.set(id, { resolve, reject });
      this.#write({ id, method, params });
    });
  }

  close() {
    // Its own commands are in its group, so they end with it.
    try {
      if (this.#child.pid) process.kill(-this.#child.pid, "SIGTERM");
    } catch {
      // It is already gone.
    }
  }
}
