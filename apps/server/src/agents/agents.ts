import type { Provider, SetupStep } from "@chat-studio/contracts";

import type { Processes } from "../instance/processes";
import type { Log } from "../log";
import { need } from "../os/resolver";
import { messageOf, Refusal } from "../refusal";
import type { AgentProvider, Health } from "./provider";

/** Looking starts a program, so an agent that was ready is not looked at again for a while. */
const FRESH = 60_000;

interface Setup {
  step: SetupStep;
  abort: AbortController;
  /** Gives the sign-in the code the person pasted. */
  give(code: string): void;
}

/** The agents of this server: how each one is, and the install or sign-in that goes on. */
export class Agents {
  readonly #known = new Map<string, { at: number; health: Promise<Health> }>();
  readonly #setups = new Map<string, Setup>();

  constructor(
    readonly providers: readonly AgentProvider[],
    readonly processes: Processes,
    readonly log: Log,
    /** Told when any of this changes. */
    readonly changed: () => void,
  ) {}

  get(id: string): AgentProvider {
    const provider = this.providers.find((each) => each.id === id);
    if (!provider)
      throw new Refusal(
        `The agent “${id}” is not available any more. Choose another one.`,
        "missing",
      );
    return provider;
  }

  async health(provider: AgentProvider, refresh = false): Promise<Health> {
    const known = this.#known.get(provider.id);
    if (known && !refresh && Date.now() - known.at < FRESH) {
      const health = await known.health;
      // While it is being set up, each line of the installer asks for the list again.
      if (health.state === "ready" || this.#setups.has(provider.id))
        return health;
    }
    const health = provider.check();
    this.#known.set(provider.id, { at: Date.now(), health });
    return health;
  }

  list(refresh = false): Promise<Provider[]> {
    return Promise.all(
      this.providers.map(async (provider) => {
        let { state, problem } = await this.health(provider, refresh);
        let models: Provider["models"] = [];
        if (state === "ready")
          try {
            models = await provider.models();
          } catch (error) {
            state = "broken";
            problem = messageOf(error);
          }
        return {
          id: provider.id,
          name: provider.name,
          state,
          problem,
          installs: provider.installs,
          setup: this.#setups.get(provider.id)?.step ?? null,
          canSteer: provider.can.steer,
          models,
        };
      }),
    );
  }

  /** Runs one install or sign-in. While one goes on for this agent, asking again changes nothing. */
  #begin(
    provider: AgentProvider,
    during: "install" | "signIn",
    first: SetupStep,
    work: (
      signal: AbortSignal,
      show: (step: SetupStep) => void,
      code: Promise<string>,
    ) => Promise<void>,
  ) {
    const old = this.#setups.get(provider.id);
    if (old && old.step.at !== "failed") return;
    const abort = new AbortController();
    let give: Setup["give"] = () => {};
    const code = new Promise<string>((resolve) => {
      give = resolve;
    });
    const setup: Setup = { step: first, abort, give };
    const show = (step: SetupStep) => {
      // It was cancelled, and maybe another one began.
      if (this.#setups.get(provider.id) !== setup) return;
      setup.step = step;
      this.changed();
    };
    this.#setups.set(provider.id, setup);
    this.changed();
    void (async () => {
      try {
        await work(abort.signal, show, code);
        show({ at: "checking" });
        const { state, problem } = await this.health(provider, true);
        if (state === (during === "install" ? "missing" : "signedOut"))
          throw new Refusal(problem ?? `${provider.name} is not ready.`);
        if (this.#setups.get(provider.id) !== setup) return;
        this.#setups.delete(provider.id);
        this.changed();
      } catch (error) {
        if (!abort.signal.aborted)
          this.log.warn(`${provider.name} was not set up`, {
            during,
            error: messageOf(error),
          });
        show({ at: "failed", during, problem: messageOf(error) });
      }
    })();
  }

  install(id: string) {
    const provider = this.get(id);
    need("curl");
    const bash = need("bash");
    this.#begin(
      provider,
      "install",
      { at: "installing", said: "" },
      async (signal, show) => {
        const child = this.processes.start(
          // Without pipefail, a download that failed would look like an install that worked.
          [bash, "-o", "pipefail", "-c", provider.installs],
          {
            role: "setup",
            name: `Installing ${provider.name}`,
            stdin: "ignore",
            stdout: "pipe",
          },
        );
        const stop = () => void this.processes.stop(child.pid);
        signal.addEventListener("abort", stop, { once: true });
        let said = "";
        const read = async (stream: ReadableStream<Uint8Array>) => {
          const text = new TextDecoder();
          for await (const part of stream) {
            const line = text
              .decode(part, { stream: true })
              .split(/[\r\n]+/)
              .findLast((each) => each.trim());
            if (!line) continue;
            said = line.trim().slice(0, 300);
            show({ at: "installing", said });
          }
        };
        const [code] = await Promise.all([
          child.exited,
          read(child.stdout),
          read(child.stderr),
        ]);
        if (code !== 0)
          throw new Refusal(said || "The installer did not say why.", "failed");
      },
    );
  }

  signIn(id: string) {
    const provider = this.get(id);
    this.#begin(provider, "signIn", { at: "starting" }, (signal, show, code) =>
      provider.signIn({
        env: this.processes.env(),
        signal,
        code,
        show: ({ url, takesCode }) => {
          // The person will open this, so it must be a web page.
          if (!/^https:\/\//.test(url))
            throw new Refusal(`${provider.name} gave no sign-in page.`);
          show({ at: "browser", url, takesCode });
        },
        started: (pid, name) =>
          void this.processes.adopt(pid, { role: "setup", name }),
      }),
    );
  }

  code(id: string, code: string) {
    const setup = this.#setups.get(this.get(id).id);
    if (setup?.step.at !== "browser" || !setup.step.takesCode)
      throw new Refusal("No sign-in waits for a code. Start it again.");
    if (!code.trim()) throw new Refusal("The code is empty.", "invalid");
    setup.step = { at: "checking" };
    setup.give(code.trim());
    this.changed();
  }

  cancel(id: string) {
    const setup = this.#setups.get(this.get(id).id);
    if (!setup) return;
    this.#setups.delete(id);
    setup.abort.abort();
    this.changed();
  }

  close() {
    for (const { abort } of this.#setups.values()) abort.abort();
    this.#setups.clear();
  }
}
