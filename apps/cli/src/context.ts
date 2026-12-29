import { openSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

import {
  ApiError,
  type Call,
  createClient,
  type InputOf,
  type Instance,
  type OutputOf,
} from "@chat-studio/contracts";
import {
  checkoutAround,
  homeFolder,
  type Identity,
  identify,
  instances,
  runningInstance,
  VERSION,
} from "@chat-studio/server/instance";
import { openOffline, type OfflineMethod } from "@chat-studio/server/offline";
import { BUN, PACKAGED, SERVER } from "@chat-studio/server/resolver";

import { type Style, styleFor, wantsColor } from "./output";
import { CliError, EXIT } from "./spec";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Asks a server to stop, and says whether its process is gone. Only the system knows, whatever its record says. */
export async function stopProcess(pid: number): Promise<boolean> {
  process.kill(pid, "SIGTERM");
  for (let i = 0; i < 200 && alive(pid); i++) await Bun.sleep(100);
  return !alive(pid);
}

/** Everything a command can use: which instance it is about, how to reach it, and how to talk to a person. */
export class Context {
  readonly style: Style;
  /** A person is there to read and answer. */
  readonly interactive: boolean;
  #identity: Identity | null = null;
  #offline: ReturnType<typeof openOffline> | undefined;
  #running: Promise<Instance | null> | null = null;

  constructor(
    readonly json: boolean,
    readonly wanted: string | undefined,
  ) {
    this.style = styleFor(!json && wantsColor(process.stdout));
    this.interactive =
      !json && process.stdin.isTTY === true && process.stdout.isTTY === true;
  }

  /** The instance of the worktree you are in, or the one you named. */
  async identity(): Promise<Identity> {
    if (this.#identity) return this.#identity;
    if (this.wanted) {
      const known = (await instances()).find(
        ({ instance }) => instance.name === this.wanted,
      );
      if (known) {
        const { name, checkout, data } = known.instance;
        this.#identity = { ...identify({ name, checkout }), data };
      } else if (this.wanted === "main" || this.wanted === "dev")
        this.#identity = identify({ name: this.wanted });
      else {
        const names = (await instances()).map(({ instance }) => instance.name);
        throw new CliError(
          `There is no instance called ${this.wanted}.`,
          EXIT.missing,
          `Known instances: ${names.join(", ") || "none yet"}. Start one from its worktree with “chat-studio open”.`,
        );
      }
    } else {
      const checkout = checkoutAround(process.cwd());
      this.#identity = identify(checkout ? { checkout } : {});
      // Whoever develops here with “bun run dev” means that one, unless the usual one runs too.
      if (this.#identity.name === "main") {
        const running = (await instances()).filter((each) => each.running);
        const named = (name: string) =>
          running.find(({ instance }) => instance.name === name)?.instance;
        const dev = named("dev");
        if (!named("main") && dev?.checkout === this.#identity.checkout)
          this.#identity = {
            ...identify({ name: "dev", checkout: dev.checkout }),
            data: dev.data,
          };
      }
    }
    return this.#identity;
  }

  running(): Promise<Instance | null> {
    this.#running ??= this.identity().then(({ name }) => runningInstance(name));
    return this.#running;
  }

  async #client(): Promise<Call | null> {
    const instance = await this.running();
    return instance
      ? createClient(`http://127.0.0.1:${new URL(instance.local).port}`)
      : null;
  }

  /** Asks the running app. */
  call: Call = async (method, ...input) => {
    const client = await this.#client();
    if (!client)
      throw new CliError(
        "Chat Studio is not running.",
        EXIT.closed,
        "Start it with “chat-studio open”.",
      );
    try {
      return await client(method, ...input);
    } catch (error) {
      if (error instanceof ApiError)
        throw new CliError(
          error.problem.message,
          error.problem.code === "missing"
            ? EXIT.missing
            : error.problem.code === "invalid"
              ? EXIT.usage
              : EXIT.failed,
        );
      throw error;
    }
  };

  /** Reads from the running app, or straight from its files while it is closed. */
  async read<M extends OfflineMethod>(
    method: M,
    input: InputOf<M>,
  ): Promise<OutputOf<M>> {
    if (await this.running()) return this.call(method, ...([input] as never));
    this.#offline ??= openOffline((await this.identity()).data);
    if (!this.#offline)
      throw new CliError(
        `The instance ${(await this.identity()).name} has no data yet.`,
        EXIT.missing,
        "Start it with “chat-studio open”.",
      );
    try {
      const handler = this.#offline.handlers[method] as (
        input: InputOf<M>,
      ) => Promise<OutputOf<M>> | OutputOf<M>;
      return await handler(input);
    } catch (error) {
      if ((error as { code?: string }).code === "missing")
        throw new CliError((error as Error).message, EXIT.missing);
      throw error;
    }
  }

  /**
   * After an update the old server still runs, and its files may be gone. A new one takes its place,
   * unless an agent works: then the old one stays until the next time.
   */
  async #replaceOld(old: Instance): Promise<Instance> {
    const { working } = await this.call("app.status");
    if (working > 0) {
      this.note(
        `An agent is working, so version ${old.version} keeps running. Run “chat-studio open” again later to use ${VERSION}.`,
      );
      return old;
    }
    this.note(`Restarting to use version ${VERSION}…`);
    if (!(await stopProcess(old.pid)))
      throw new CliError(
        `Version ${old.version} did not stop.`,
        EXIT.failed,
        "Try “chat-studio stop” in a moment.",
      );
    this.#running = null;
    return this.start();
  }

  /** Starts the server on its own, so it stays when this command ends. */
  async start(): Promise<Instance> {
    const known = await this.running();
    if (known)
      return PACKAGED && known.version !== VERSION
        ? this.#replaceOld(known)
        : known;
    const identity = await this.identity();
    const folder = join(homeFolder(), "instances");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    // Each start has its own file, so two at once can both be read.
    const file = join(folder, `${identity.name}.${process.pid}.out`);
    const said = () => Bun.file(file).text();
    const out = openSync(file, "w", 0o600);
    const child = Bun.spawn(
      [
        BUN,
        SERVER,
        "--json",
        "--name",
        identity.name,
        "--checkout",
        identity.checkout,
        "--data",
        identity.data,
      ],
      {
        // An update replaces the folder of the package, so an installed server does not stand in it.
        cwd: PACKAGED ? homedir() : identity.checkout,
        detached: true,
        stdin: "ignore",
        stdout: out,
        stderr: out,
      },
    );
    child.unref();
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const instance = await runningInstance(identity.name);
      if (instance && instance.pid === child.pid) {
        rmSync(file, { force: true });
        this.#running = Promise.resolve(instance);
        return instance;
      }
      if (child.exitCode !== null) {
        // Another command may have started it at the same moment, and still be on its way.
        for (let i = 0; i < 100; i++) {
          const other = await runningInstance(identity.name);
          if (other) {
            rmSync(file, { force: true });
            this.#running = Promise.resolve(other);
            return other;
          }
          if (!/already runs/.test(await said())) break;
          await Bun.sleep(50);
        }
        const words = await said();
        const problem = /"problem":"((?:[^"\\]|\\.)*)"/.exec(words)?.[1];
        throw new CliError(
          problem
            ? (JSON.parse(`"${problem}"`) as string)
            : `Chat Studio did not start. ${words.trim().split("\n").at(-1) ?? ""}`,
          EXIT.failed,
          "Read its log with “chat-studio logs --level warn”.",
        );
      }
      await Bun.sleep(40);
    }
    throw new CliError(
      "Chat Studio did not start within 30 seconds.",
      EXIT.failed,
      "Read its log with “chat-studio logs --level warn”.",
    );
  }

  /** Asks a person. Without one it stops, and never waits for input that cannot come. */
  async confirm(question: string, yes: boolean): Promise<void> {
    if (yes) return;
    if (!this.interactive)
      throw new CliError(
        "This needs a yes, and there is nobody to ask.",
        EXIT.unconfirmed,
        "Add --yes if you are sure.",
      );
    const line = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const answer = await line.question(
      `${question} ${this.style.dim("[y/N]")} `,
    );
    line.close();
    if (!/^y(es)?$/i.test(answer.trim()))
      throw new CliError("Nothing was changed.", EXIT.unconfirmed);
  }

  /** Progress for a person. It goes to stderr, so it never mixes with the output. */
  note(text: string) {
    if (!this.json && process.stderr.isTTY)
      process.stderr.write(
        `${styleFor(wantsColor(process.stderr)).dim(text)}\n`,
      );
  }

  close() {
    this.#offline?.close();
  }
}
