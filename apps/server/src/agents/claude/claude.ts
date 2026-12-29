import { spawn } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import {
  createSdkMcpServer,
  type Options,
  type Query,
  query,
  type SDKMessage,
  type SDKUserMessage,
  tool,
} from "@anthropic-ai/claude-agent-sdk/core";
import type { AgentChoice, Model } from "@chat-studio/contracts";
import { Schema } from "effect";
import { z } from "zod";

import { find, helpFor, INSTALL, need } from "../../os/resolver";
import { messageOf, Refusal } from "../../refusal";
import { callTool } from "../mcp";
import {
  type AgentEvent,
  type AgentMessage,
  type AgentProvider,
  type AgentSession,
  type Health,
  Mailbox,
  once,
  READY,
  type SignIn,
  type StartOptions,
  type Tool,
} from "../provider";
import { describe, requestOf } from "./labels";

const SERVER = "studio";
/** Claude's own tools that help here. Anything else, such as its own questions, has a Chat Studio tool instead. */
const OWN_TOOLS = [
  "Read",
  "Glob",
  "Grep",
  "Bash",
  "Write",
  "Edit",
  "Skill",
  "WebFetch",
];
/** People take hours to answer. Neither a held tool nor a question may time out before that. */
const PATIENCE_SECONDS = 7 * 86_400;

/** Our own agent may itself run inside Claude Code. These variables would make the new one think it is that session. */
const cleaned = (env: Record<string, string | undefined>) =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        name !== "CLAUDECODE" &&
        !/^CLAUDE_CODE_(ENTRYPOINT|SESSION|SSE|MESS|CHILD|EXEC|PARENT|REMOTE|TASK|EFFORT)/.test(
          name,
        ),
    ),
  );

const environment = (env: Record<string, string | undefined>) => ({
  ...cleaned(env),
  CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
  MCP_TOOL_TIMEOUT: String(PATIENCE_SECONDS * 1000),
  MCP_CONNECTION_NONBLOCKING: "0",
});

export const asClaudeTool = (each: Tool) => {
  const { schema } = Schema.toJsonSchemaDocument(each.input);
  // A tool without input has no list of properties to read.
  const shape = schema.properties
    ? (z.fromJSONSchema(schema) as z.ZodObject).shape
    : {};
  return tool(each.name, each.description, shape, (raw) => callTool(each, raw));
};

type Effort = NonNullable<Options["effort"]>;

class ClaudeSession implements AgentSession {
  readonly events = new Mailbox<AgentEvent>();
  readonly #input = new Mailbox<SDKUserMessage>();
  readonly #query: Query;
  /** Messages Claude has not finished with. A turn is over only when this is empty. */
  readonly #open = new Set<string>();
  readonly #running = new Set<string>();
  #quiet = false;
  #working = false;
  /** Older versions do not report on each message. For them a result ends the turn. */
  #reportsMessages = false;
  #token = "";
  #closed = false;
  #interrupted: (() => void) | null = null;
  #choice: AgentChoice;

  constructor(options: StartOptions, resume?: string) {
    this.#choice = options.choice;
    this.#query = query({
      prompt: this.#input,
      options: {
        pathToClaudeCodeExecutable: need("claude"),
        cwd: options.cwd,
        additionalDirectories: options.folders,
        model: options.choice.model,
        ...(options.choice.effort && {
          effort: options.choice.effort as Effort,
        }),
        ...(resume && { resume }),
        env: environment(options.env),
        includePartialMessages: true,
        extraArgs: { "replay-user-messages": null },
        // Your own skills and the project's instructions teach it how to run the app.
        settingSources: ["user", "project", "local"],
        systemPrompt: {
          type: "preset",
          preset: "claude_code",
          append: options.instructions,
        },
        tools: OWN_TOOLS,
        mcpServers: {
          [SERVER]: createSdkMcpServer({
            name: SERVER,
            tools: options.tools.map(asClaudeTool),
            alwaysLoad: true,
          }),
        },
        strictMcpConfig: true,
        permissionMode: "default",
        hooks: {
          PreToolUse: [
            {
              timeout: PATIENCE_SECONDS,
              hooks: [
                async (event) => {
                  if (event.hook_event_name !== "PreToolUse") return {};
                  const mine = event.tool_name.startsWith(`mcp__${SERVER}__`);
                  // Chat Studio's tools do their own checks, and wait there while you hold the agent.
                  const verdict = mine
                    ? ({ allow: true } as const)
                    : await options.authorize(
                        requestOf(
                          event.tool_name,
                          event.tool_input as Record<string, unknown>,
                          options.cwd,
                        ),
                      );
                  return {
                    hookSpecificOutput: verdict.allow
                      ? {
                          hookEventName: "PreToolUse",
                          permissionDecision: "allow",
                        }
                      : {
                          hookEventName: "PreToolUse",
                          permissionDecision: "deny",
                          permissionDecisionReason: verdict.reason,
                        },
                  };
                },
              ],
            },
          ],
        },
        canUseTool: async () => ({
          behavior: "deny",
          message:
            "Your settings do not allow this. Find another way, or ask the person.",
        }),
        spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
          const child = spawn(command, args, {
            cwd,
            env: env,
            signal,
            stdio: ["pipe", "pipe", "ignore"],
            detached: true,
          });
          if (child.pid) options.started(child.pid, "Claude");
          return child;
        },
      },
    });
    void this.#listen();
  }

  async #listen() {
    try {
      for await (const message of this.#query) this.#hear(message);
      if (!this.#closed)
        this.events.push({
          type: "failed",
          message: "Claude closed without saying why.",
        });
    } catch (error) {
      if (!this.#closed)
        this.events.push({
          type: "failed",
          message: explain(messageOf(error)),
          forgotten: FORGOTTEN.test(messageOf(error)),
        });
    } finally {
      this.#interrupted?.();
      this.events.close();
      this.#input.close();
    }
  }

  #hear(
    message:
      | SDKMessage
      | {
          type: "command_lifecycle";
          state?: string;
          command_uuid?: string;
          uuid?: string;
        },
  ) {
    if (
      "session_id" in message &&
      message.session_id &&
      message.session_id !== this.#token
    ) {
      this.#token = message.session_id;
      this.events.push({ type: "resumable", token: this.#token });
    }
    switch (message.type) {
      case "command_lifecycle": {
        this.#reportsMessages = true;
        const id = message.command_uuid ?? message.uuid ?? "";
        if (message.state && !["queued", "started"].includes(message.state))
          this.#open.delete(id);
        this.#settle();
        return;
      }
      case "system":
        if (message.subtype === "session_state_changed") {
          this.#quiet = message.state === "idle";
          this.#settle();
        }
        return;
      case "stream_event":
        if (
          message.parent_tool_use_id === null &&
          message.event.type === "content_block_delta" &&
          message.event.delta.type === "text_delta"
        )
          this.events.push({ type: "words", text: message.event.delta.text });
        return;
      case "assistant":
        if (message.parent_tool_use_id !== null) return;
        for (const block of message.message.content) {
          if (block.type === "text" && block.text.trim())
            this.events.push({ type: "said", text: block.text });
          if (
            block.type === "tool_use" &&
            !block.name.startsWith(`mcp__${SERVER}__`)
          ) {
            this.#running.add(block.id);
            this.events.push({
              type: "tool.started",
              id: block.id,
              ...describe(block.name, block.input as Record<string, unknown>),
            });
          }
        }
        return;
      case "user": {
        const { content } = message.message;
        if (typeof content === "string") return;
        for (const block of content) {
          if (
            block.type !== "tool_result" ||
            !this.#running.delete(block.tool_use_id)
          )
            continue;
          const words =
            typeof block.content === "string"
              ? block.content
              : (block.content ?? [])
                  .flatMap((part) => (part.type === "text" ? [part.text] : []))
                  .join("\n");
          this.events.push({
            type: "tool.ended",
            id: block.tool_use_id,
            ok: !block.is_error,
            ...(block.is_error && {
              note: words.replace(/<\/?tool_use_error>/g, "").slice(0, 300),
            }),
          });
        }
        return;
      }
      case "result":
        this.#interrupted?.();
        if (
          message.subtype !== "success" &&
          message.terminal_reason !== "aborted_tools" &&
          message.terminal_reason !== "aborted_streaming"
        )
          this.events.push({
            type: "said",
            text: `I had to stop: ${explain(message.errors.join(" ") || message.subtype)}`,
          });
        if (!this.#reportsMessages) {
          this.#open.clear();
          this.#quiet = true;
          this.#settle();
        }
    }
  }

  #settle() {
    if (!this.#quiet || this.#open.size > 0) return;
    this.#quiet = false;
    this.#working = false;
    this.events.push({ type: "turn.ended" });
  }

  get idle() {
    return !this.#working;
  }

  #say({ text, pictures }: AgentMessage) {
    this.#working = true;
    const uuid = crypto.randomUUID();
    this.#open.add(uuid);
    this.#input.push({
      type: "user",
      uuid,
      // “next” joins the turn after the tool that runs now. “now” would break that tool off.
      priority: "next",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          ...pictures.map(({ type, data }) => ({
            type: "image" as const,
            source: { type: "base64" as const, media_type: type, data },
          })),
          { type: "text" as const, text },
        ],
      },
    });
  }

  send(message: AgentMessage) {
    this.#say(message);
  }
  steer(message: AgentMessage) {
    this.#say(message);
  }

  async interrupt() {
    if (this.#closed) return;
    const over = new Promise<void>((resolve) => {
      this.#interrupted = resolve;
    });
    await Promise.race([
      this.#query.interrupt().then(() => over),
      over,
      Bun.sleep(3000),
    ]).catch(() => {});
    this.#interrupted = null;
  }

  async configure(choice: AgentChoice) {
    if (choice.model !== this.#choice.model)
      await this.#query.setModel(choice.model);
    if (choice.effort !== this.#choice.effort)
      await this.#query.applyFlagSettings({
        effortLevel: choice.effort as Effort | null,
      });
    this.#choice = choice;
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#input.close();
    this.#query.close();
    this.events.close();
  }
}

const FORGOTTEN = /No conversation found/i;

/** Turns what the program prints into something a person can act on. */
const explain = (problem: string) => {
  if (/log ?in|authenticat|oauth|api key|401/i.test(problem))
    return "Claude is signed out. Sign in on the welcome page, which Settings opens under Agent.";
  if (/usage limit|rate limit|429/i.test(problem))
    return "Your Claude plan has reached its limit for now. Try again later, or choose another model.";
  if (FORGOTTEN.test(problem)) return "Claude no longer has this conversation.";
  return problem.slice(0, 400);
};

async function listModels(): Promise<Model[]> {
  const input = new Mailbox<SDKUserMessage>();
  const session = query({
    prompt: input,
    options: {
      pathToClaudeCodeExecutable: need("claude"),
      cwd: tmpdir(),
      settingSources: [],
      env: cleaned(process.env),
      tools: [],
      strictMcpConfig: true,
    },
  });
  try {
    const list = await Promise.race([
      session.supportedModels(),
      Bun.sleep(20_000).then(() => {
        throw new Refusal(
          "Claude did not answer. Run “claude” in a terminal to see why.",
          "failed",
        );
      }),
    ]);
    return list.map((model) => ({
      id: model.value,
      name: model.displayName,
      detail: model.description,
      efforts: model.supportsEffort
        ? [...(model.supportedEffortLevels ?? [])]
        : [],
    }));
  } finally {
    input.close();
    session.close();
  }
}

const models = once(listModels);

/** Asks Claude Code itself, which knows every way to sign in. */
async function check(): Promise<Health> {
  const program = find("claude");
  if (!program)
    return {
      state: "missing",
      problem: `Claude Code was not found. ${helpFor("claude")}`,
    };
  let text: string;
  try {
    const child = Bun.spawn([program, "auth", "status", "--json"], {
      env: cleaned(process.env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 20_000,
    });
    text = await new Response(child.stdout).text();
  } catch (error) {
    return { state: "broken", problem: messageOf(error) };
  }
  // An older version does not know this question. It says what is wrong when a chat starts.
  return /"loggedIn":\s*false/.test(text)
    ? { state: "signedOut", problem: "Claude is signed out." }
    : READY;
}

const SIGN_IN_PAGE =
  /https:\/\/([\w-]+\.)*(claude\.ai|claude\.com|anthropic\.com)\/[^\s"'<>]+/;

/** Runs “claude auth login”, and shows its page instead of letting it open one. Claude Code keeps the sign-in. */
async function signIn({ env, signal, show, code, started }: SignIn) {
  signal.throwIfAborted();
  const folder = await mkdtemp(join(tmpdir(), "chat-studio-sign-in-"));
  // Claude opens a page that comes back to this computer by itself, but prints one that shows a code.
  const browser = join(folder, "browser");
  const opened = join(folder, "url");
  await writeFile(
    browser,
    `#!/bin/sh\nprintf '%s' "$1" > "${opened}.new" && mv "${opened}.new" "${opened}"\n`,
  );
  await chmod(browser, 0o700);
  const child = spawn(need("claude"), ["auth", "login", "--claudeai"], {
    cwd: folder,
    env: { ...cleaned(env), BROWSER: browser },
    stdio: ["pipe", "pipe", "ignore"],
    detached: true,
  });
  child.stdin.on("error", () => {});
  if (child.pid) started(child.pid, "Claude");
  const stop = () => {
    try {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    } catch {
      // It is already gone.
    }
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const ended = new Promise<number | null>((resolve) => {
      child.on("error", () => resolve(null));
      child.on("close", resolve);
    });
    let shown = false;
    createInterface({ input: child.stdout }).on("line", (line) => {
      const printed = SIGN_IN_PAGE.exec(Bun.stripANSI(line))?.[0];
      if (!printed || shown) return;
      shown = true;
      void (async () => {
        let own = "";
        for (let i = 0; i < 20 && !own; i++) {
          own = await readFile(opened, "utf8").catch(() => "");
          if (!own) await Bun.sleep(50);
        }
        const returns =
          /[?&]redirect_uri=http(%3A|:)(%2F|\/){2}(localhost|127)/i;
        if (SIGN_IN_PAGE.test(own) && returns.test(own))
          show({ url: own, takesCode: false });
        else show({ url: printed, takesCode: true });
      })();
    });
    void code.then((pasted) => child.stdin.write(`${pasted}\n`));
    const status = await ended;
    signal.throwIfAborted();
    if (status !== 0)
      throw new Refusal(
        shown
          ? "Claude did not accept the sign-in. Try again."
          : "Claude gave no sign-in page. Run “claude” in a terminal to see why.",
        "failed",
      );
    models.forget();
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await rm(folder, { recursive: true, force: true });
  }
}

export const claude: AgentProvider = {
  id: "claude",
  name: "Claude",
  installs: INSTALL.claude,
  can: { steer: true, effort: true },
  check,
  models: models.get,
  signIn,
  start: async (options) => new ClaudeSession(options),
  resume: async (token, options) => new ClaudeSession(options, token),
};
