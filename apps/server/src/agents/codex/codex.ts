import type { AgentChoice, Model } from "@chat-studio/contracts";

import { realpath } from "node:fs/promises";

import { find, helpFor, INSTALL } from "../../os/resolver";
import { messageOf, Refusal } from "../../refusal";
import { serveTools } from "../mcp";
import {
  type AgentEvent,
  type AgentMessage,
  type AgentProvider,
  type AgentSession,
  Mailbox,
  once,
  READY,
  type StartOptions,
  type Verdict,
} from "../provider";
import { AppServer } from "./app-server";
import { withoutRules } from "./home";
import { describe, type Item } from "./labels";

/** People take hours to answer, and our tools wait for them. */
const PATIENCE_SECONDS = 7 * 86_400;

interface Turn {
  id: string;
  status: "completed" | "interrupted" | "failed" | "inProgress";
  error: { message: string; codexErrorInfo: unknown } | null;
}
type Decision = { decision: "accept" | "decline" };

class CodexSession implements AgentSession {
  readonly events = new Mailbox<AgentEvent>();
  readonly #tools;
  readonly #options: StartOptions;
  readonly #ready: Promise<AppServer>;
  #choice: AgentChoice;
  /** The effort in the person's own Codex settings. */
  #usual: string | null = null;
  #thread = "";
  /** The turn that goes on, as Codex names it. */
  #turn: string | null = null;
  #lastTurn = "";
  /** Not handed to Codex yet. */
  #inbox: AgentMessage[] = [];
  /** Handed over, but Codex has not said that it read them. */
  readonly #unread = new Map<string, AgentMessage>();
  #handing: Promise<void> | null = null;
  #working = false;
  #closed = false;
  #interrupted: (() => void) | null = null;
  readonly #running = new Map<string, Item>();
  readonly #refused = new Map<string, string>();

  constructor(options: StartOptions, resume?: string) {
    this.#options = options;
    this.#choice = options.choice;
    this.#tools = serveTools(options.tools);
    this.#ready = this.#open(resume);
    this.#ready.catch((error: unknown) => this.#fail(messageOf(error)));
  }

  async #open(resume?: string): Promise<AppServer> {
    const { cwd, env, started } = this.#options;
    const server = await AppServer.start({
      cwd,
      env: await withoutRules(env),
      started,
      listener: {
        hear: (method, params) => this.#hear(method, params),
        answer: (method, params) => this.#answer(method, params),
      },
    });
    void server.ended.then(() =>
      this.#fail("Codex closed without saying why."),
    );
    try {
      await this.#begin(server, resume);
    } catch (error) {
      server.close();
      throw error;
    }
    return server;
  }

  async #begin(server: AppServer, resume?: string) {
    const { cwd, instructions } = this.#options;
    const { config } = await server.request<{
      config: {
        mcp_servers?: object | null;
        model_reasoning_effort?: string | null;
      };
    }>("config/read", { cwd, includeLayers: false });
    this.#usual = config.model_reasoning_effort ?? null;
    // Only our tools: other servers of the person start slowly, and nobody would check what they do.
    const others = Object.fromEntries(
      Object.keys(config.mcp_servers ?? {}).map((name) => [
        name,
        { enabled: false },
      ]),
    );
    const { thread } = await server.request<{ thread: { id: string } }>(
      resume ? "thread/resume" : "thread/start",
      {
        ...(resume && { threadId: resume, excludeTurns: true }),
        cwd,
        model: this.#choice.model,
        developerInstructions: instructions,
        // Codex asks before each command that could change something, and “authorize” answers.
        approvalPolicy: "untrusted",
        approvalsReviewer: "user",
        // As with Claude, allowed commands start apps and browsers, which a sandbox would break.
        sandbox: "danger-full-access",
        config: {
          "features.apps": false,
          "features.plugins": false,
          // Without this Codex trusts the project from now on, and runs the programs its settings name.
          projects: { [await realpath(cwd)]: { trust_level: "untrusted" } },
          mcp_servers: {
            ...others,
            studio: {
              url: this.#tools.url,
              http_headers: this.#tools.headers,
              required: true,
              tool_timeout_sec: PATIENCE_SECONDS,
              default_tools_approval_mode: "approve",
              // Inside its scripts Codex would ask again and again whether a waiting tool is done.
              omit_tools_from: ["code_mode", "deferred"],
            },
          },
        },
      },
    );
    this.#thread = thread.id;
    this.events.push({ type: "resumable", token: thread.id });
  }

  #fail(problem: string) {
    if (this.#closed) return;
    this.events.push({
      type: "failed",
      message: explain(problem),
      forgotten: FORGOTTEN.test(problem),
    });
    void this.close();
  }

  #hear(
    method: string,
    params: {
      threadId?: string;
      turn: Turn;
      item: Item;
      delta: string;
    },
  ) {
    // Helpers that Codex starts have threads of their own.
    if (params.threadId !== this.#thread) return;
    switch (method) {
      case "item/agentMessage/delta":
        this.events.push({ type: "words", text: params.delta });
        return;
      case "item/started":
        this.#began(params.item);
        return;
      case "item/completed":
        this.#finished(params.item);
        return;
      case "turn/completed":
        this.#turnOver(params.turn);
    }
  }

  #began(item: Item) {
    if (item.type === "userMessage") {
      if (item.clientId) this.#unread.delete(item.clientId);
      return;
    }
    const words = describe(item);
    if (!words || this.#running.has(item.id)) return;
    this.#running.set(item.id, item);
    this.events.push({ type: "tool.started", id: item.id, ...words });
  }

  #finished(item: Item) {
    this.#began(item);
    if (item.type === "agentMessage" && item.text.trim())
      this.events.push({ type: "said", text: item.text });
    if (!this.#running.delete(item.id)) return;
    const ok = !("status" in item) || item.status === "completed";
    const note =
      this.#refused.get(item.id) ??
      ("aggregatedOutput" in item ? item.aggregatedOutput?.slice(-300) : "");
    this.#refused.delete(item.id);
    this.events.push({
      type: "tool.ended",
      id: item.id,
      ok,
      ...(!ok && note && { note }),
    });
  }

  #turnOver({ id, status, error }: Turn) {
    this.#turn = null;
    this.#lastTurn = id;
    if (status === "failed")
      this.events.push({
        type: "said",
        text: `I had to stop: ${explain(error?.message ?? "Codex did not say why.")}`,
      });
    // A message can arrive in the instant a turn ends. It starts the next one.
    if (status === "completed") this.#inbox.unshift(...this.#unread.values());
    this.#unread.clear();
    this.#interrupted?.();
    this.#hand();
  }

  /** Hands over what waits, one message after the other. The work is over when nothing is left. */
  #hand() {
    this.#handing ??= (async () => {
      try {
        const server = await this.#ready;
        for (let next; (next = this.#inbox.shift());)
          await this.#give(server, next);
      } catch (error) {
        // When it could not start, that has been said already.
        this.#fail(messageOf(error));
      }
      this.#handing = null;
      if (this.#turn || !this.#working || this.#closed) return;
      this.#working = false;
      this.events.push({ type: "turn.ended" });
    })();
  }

  async #give(server: AppServer, message: AgentMessage) {
    const id = crypto.randomUUID();
    const input = {
      threadId: this.#thread,
      clientUserMessageId: id,
      input: [
        ...message.pictures.map(({ type, data }) => ({
          type: "image",
          url: `data:${type};base64,${data}`,
        })),
        { type: "text", text: message.text, text_elements: [] },
      ],
    };
    if (this.#turn) {
      this.#unread.set(id, message);
      try {
        await server.request("turn/steer", {
          ...input,
          expectedTurnId: this.#turn,
        });
        return;
      } catch {
        // The turn ended first, and then this message is in the inbox again.
        if (!this.#unread.delete(id)) return;
      }
    }
    const { turn } = await server.request<{ turn: Turn }>("turn/start", {
      ...input,
      model: this.#choice.model,
      effort: await this.#effort(),
    });
    // A very short turn can be over before this answer is read.
    if (turn.id !== this.#lastTurn) this.#turn = turn.id;
  }

  /** Codex keeps the last effort until it hears another one, so “default” has to be named. */
  async #effort() {
    const { effort, model } = this.#choice;
    if (effort) return effort;
    const known = (await catalog.get()).find((each) => each.model === model);
    const able = known?.supportedReasoningEfforts.some(
      ({ reasoningEffort }) => reasoningEffort === this.#usual,
    );
    return able ? this.#usual : (known?.defaultReasoningEffort ?? null);
  }

  async #answer(
    method: string,
    params: { itemId: string; command?: string | null; cwd?: string | null },
  ): Promise<object> {
    switch (method) {
      case "item/commandExecution/requestApproval":
        return this.#decide(
          params.itemId,
          await this.#options.authorize({
            kind: "command",
            command: params.command ?? "",
            cwd: params.cwd ?? this.#options.cwd,
          }),
        );
      case "item/fileChange/requestApproval": {
        const item = this.#running.get(params.itemId);
        const paths =
          item?.type === "fileChange"
            ? item.changes.flatMap(({ path, kind }) => [
                path,
                ...(kind.move_path ? [kind.move_path] : []),
              ])
            : [];
        let verdict: Verdict = paths.length
          ? { allow: true }
          : { allow: false, reason: "Say which files you want to change." };
        for (const path of paths)
          if (verdict.allow)
            verdict = await this.#options.authorize({ kind: "write", path });
        return this.#decide(params.itemId, verdict);
      }
      case "mcpServer/elicitation/request":
        return { action: "decline", content: null, _meta: null };
      case "item/permissions/requestApproval":
        return { permissions: {}, scope: "turn" };
      default:
        throw new Error("Chat Studio does not offer this.");
    }
  }

  async #decide(item: string, verdict: Verdict): Promise<Decision> {
    if (verdict.allow) return { decision: "accept" };
    this.#refused.set(item, verdict.reason);
    // Codex has no place for a reason in its answer, and without one it would only try again.
    if (this.#turn)
      await (
        await this.#ready
      )
        .request("turn/steer", {
          threadId: this.#thread,
          expectedTurnId: this.#turn,
          input: [
            {
              type: "text",
              text: `Chat Studio refused that: ${verdict.reason}`,
              text_elements: [],
            },
          ],
        })
        .catch(() => {});
    return { decision: "decline" };
  }

  get idle() {
    return !this.#working;
  }

  send(message: AgentMessage) {
    this.#working = true;
    this.#inbox.push(message);
    this.#hand();
  }
  steer(message: AgentMessage) {
    this.send(message);
  }

  async interrupt() {
    if (this.#closed || !this.#working) return;
    this.#inbox = [];
    this.#unread.clear();
    const stop = async () => {
      await this.#handing;
      if (!this.#turn) return;
      const over = new Promise<void>((resolve) => {
        this.#interrupted = resolve;
      });
      await (
        await this.#ready
      ).request("turn/interrupt", {
        threadId: this.#thread,
        turnId: this.#turn,
      });
      await over;
    };
    await Promise.race([stop(), Bun.sleep(3000)]).catch(() => {});
    this.#interrupted = null;
  }

  /** Codex takes the model and effort with each turn, so the next one has them. */
  async configure(choice: AgentChoice) {
    this.#choice = choice;
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    this.events.close();
    this.#interrupted?.();
    void this.#ready.then(
      (server) => server.close(),
      () => {},
    );
    void this.#tools.close();
  }
}

const FORGOTTEN = /no rollout found|thread not found|not find (the )?thread/i;

/** Turns what the program says into something a person can act on. */
const explain = (problem: string) => {
  if (/unauthorized|401|log ?in|sign(ed)? ?in|refresh token/i.test(problem))
    return "Codex is signed out. Sign in on the welcome page, which Settings opens under Agent.";
  if (/usage limit|rate limit|429/i.test(problem))
    return "Your Codex plan has reached its limit for now. Try again later, or choose another model.";
  if (FORGOTTEN.test(problem)) return "Codex no longer has this conversation.";
  return problem.slice(0, 400);
};

/** Asks a Codex that ends right after. */
async function briefly<T>(work: (server: AppServer) => Promise<T>): Promise<T> {
  const server = await AppServer.start({ env: process.env });
  try {
    return await Promise.race([
      work(server),
      Bun.sleep(20_000).then(() => {
        throw new Refusal(
          "Codex did not answer. Run “codex” in a terminal to see why.",
          "failed",
        );
      }),
    ]);
  } finally {
    server.close();
  }
}

interface CodexModel {
  model: string;
  displayName: string;
  description: string;
  supportedReasoningEfforts: { reasoningEffort: string }[];
  defaultReasoningEffort: string;
}

const catalog = once(() =>
  briefly(async (server) => {
    const list: CodexModel[] = [];
    let cursor: string | null = null;
    do {
      const page: { data: CodexModel[]; nextCursor: string | null } =
        await server.request("model/list", { cursor });
      list.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    return list;
  }),
);

export const codex: AgentProvider = {
  id: "codex",
  name: "Codex",
  installs: INSTALL.codex,
  can: { steer: true, effort: true },
  async check() {
    if (!find("codex"))
      return {
        state: "missing",
        problem: `Codex was not found. ${helpFor("codex")}`,
      };
    try {
      const { account, requiresOpenaiAuth } = await briefly((server) =>
        server.request<{ account: object | null; requiresOpenaiAuth: boolean }>(
          "account/read",
          { refreshToken: false },
        ),
      );
      // Someone with a model provider of their own needs no OpenAI account.
      return account || !requiresOpenaiAuth
        ? READY
        : { state: "signedOut", problem: "Codex is signed out." };
    } catch (error) {
      return { state: "broken", problem: messageOf(error) };
    }
  },
  models: async (): Promise<Model[]> =>
    (await catalog.get()).map((each) => ({
      id: each.model,
      name: each.displayName,
      detail: each.description,
      efforts: each.supportedReasoningEfforts.map(
        ({ reasoningEffort }) => reasoningEffort,
      ),
    })),
  async signIn({ env, signal, show, started }) {
    signal.throwIfAborted();
    let finish: (result: { success: boolean; error: string | null }) => void;
    const finished = new Promise<{ success: boolean; error: string | null }>(
      (resolve) => {
        finish = resolve;
      },
    );
    const server = await AppServer.start({
      env,
      started,
      listener: {
        hear: (method, params) => {
          if (method === "account/login/completed") finish(params);
        },
      },
    });
    const stop = () => server.close();
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      const { authUrl } = await server.request<{ authUrl: string }>(
        "account/login/start",
        { type: "chatgpt" },
      );
      // Codex itself waits for the browser to come back, so there is no code to paste.
      show({ url: authUrl, takesCode: false });
      const { success, error } = await Promise.race([
        finished,
        server.ended.then(() => ({
          success: false,
          error: "Codex closed before the sign-in was done.",
        })),
      ]);
      if (!success)
        throw new Refusal(
          error ?? "Codex did not accept the sign-in.",
          "failed",
        );
      catalog.forget();
    } finally {
      signal.removeEventListener("abort", stop);
      server.close();
    }
  },
  start: async (options) => new CodexSession(options),
  resume: async (token, options) => new CodexSession(options, token),
};
