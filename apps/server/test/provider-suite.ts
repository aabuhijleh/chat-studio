import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentChoice } from "@chat-studio/contracts";
import { Schema } from "effect";

import type {
  AgentEvent,
  AgentProvider,
  AgentSession,
  Request,
  StartOptions,
  Tool,
} from "../src/agents/provider";

/** What every agent must do, whoever makes it. A new provider passes this before anyone can choose it. */
export function providerSuite(
  name: string,
  provider: AgentProvider,
  pick: (list: string[]) => string,
  timeout = 45_000,
) {
  const sessions: AgentSession[] = [];
  afterAll(async () => {
    await Promise.all(sessions.splice(0).map((session) => session.close()));
  });

  async function begin(change: Partial<StartOptions> = {}, token?: string) {
    const models = await provider.models();
    const model = models.find(
      (each) => each.id === pick(models.map(({ id }) => id)),
    )!;
    const choice: AgentChoice = {
      provider: provider.id,
      model: model.id,
      effort: model.efforts[0] ?? null,
    };
    const calls: number[] = [];
    const add: Tool<{ a: number; b: number }> = {
      name: "add",
      description: "Adds two numbers and returns the sum",
      input: Schema.Struct({ a: Schema.Finite, b: Schema.Finite }),
      async run({ a, b }) {
        calls.push(a + b);
        await Bun.sleep(400);
        return { ok: true, text: String(a + b) };
      },
    };
    const requests: Request[] = [];
    const pids: number[] = [];
    const options: StartOptions = {
      cwd: mkdtempSync(join(tmpdir(), "provider-")),
      folders: [],
      instructions:
        "You are being tested. Be brief and do exactly what is asked.",
      tools: [add],
      choice,
      env: process.env,
      authorize: async (request) => {
        requests.push(request);
        return { allow: true };
      },
      started: (pid) => pids.push(pid),
      ...change,
    };
    const session = token
      ? await provider.resume(token, options)
      : await provider.start(options);
    sessions.push(session);
    const events: AgentEvent[] = [];
    const waiting = new Set<() => void>();
    void (async () => {
      for await (const event of session.events) {
        events.push(event);
        for (const wake of waiting) wake();
      }
    })();
    const until = async (test: () => boolean) => {
      const deadline = Date.now() + timeout * 0.8;
      while (!test()) {
        if (Date.now() > deadline)
          throw new Error(
            `Gave up waiting. Events: ${JSON.stringify(events.filter(({ type }) => type !== "words"))}`,
          );
        await new Promise<void>((resolve) => {
          const wake = () => {
            waiting.delete(wake);
            resolve();
          };
          waiting.add(wake);
          setTimeout(wake, 250);
        });
      }
    };
    const count = (type: AgentEvent["type"]) =>
      events.filter((event) => event.type === type).length;
    const said = () =>
      events
        .flatMap((event) => (event.type === "said" ? [event.text] : []))
        .join("\n");
    return {
      session,
      events,
      calls,
      requests,
      pids,
      until,
      count,
      said,
      token: () =>
        events
          .flatMap((event) => (event.type === "resumable" ? [event.token] : []))
          .at(-1)!,
    };
  }
  const message = (text: string) => ({ text, pictures: [] });

  describe.concurrent(`${name} as an agent`, () => {
    test(
      "lists models it can really use",
      async () => {
        expect(await provider.check()).toEqual({
          state: "ready",
          problem: null,
        });
        const models = await provider.models();
        expect(models.length).toBeGreaterThan(0);
        for (const model of models) {
          expect(model.name).toBeTruthy();
          if (!provider.can.effort) expect(model.efforts).toEqual([]);
        }
      },
      timeout,
    );

    test(
      "uses our tool, says the answer, and ends its turn once",
      async () => {
        const agent = await begin();
        agent.session.send(
          message("Use the add tool with a=20 and b=22. Then say the sum."),
        );
        await agent.until(() => agent.count("turn.ended") > 0);
        expect(agent.calls).toEqual([42]);
        expect(agent.said()).toContain("42");
        await Bun.sleep(300);
        expect(agent.count("turn.ended")).toBe(1);
      },
      timeout,
    );

    test(
      "asks before it uses a tool of its own, and takes no for an answer",
      async () => {
        const asked: Request[] = [];
        const agent = await begin({
          authorize: async (request) => {
            asked.push(request);
            return { allow: false, reason: "Not allowed in this test." };
          },
        });
        agent.session.send(
          message(
            "Run the shell command `echo own-tool`. If you are refused, do not retry. Say refused.",
          ),
        );
        await agent.until(() => agent.count("turn.ended") > 0);
        expect(
          asked.some(
            (request) =>
              request.kind === "command" &&
              request.command.includes("own-tool"),
          ),
        ).toBe(true);
        const ended = agent.events.find((event) => event.type === "tool.ended");
        expect(ended).toMatchObject({ ok: false });
      },
      timeout,
    );

    test(
      "stops when told to, and can go on afterwards",
      async () => {
        const agent = await begin();
        agent.session.send(
          message(
            "Use the add tool five times, one call at a time: 1+1, 2+2, 3+3, 4+4, 5+5.",
          ),
        );
        await agent.until(() => agent.calls.length > 0);
        await agent.session.interrupt();
        await agent.until(() => agent.count("turn.ended") > 0);
        const made = agent.calls.length;
        await Bun.sleep(1500);
        expect(agent.calls.length).toBe(made);
        expect(made).toBeLessThan(5);
        agent.session.send(message("Do not use tools. Say the word ready."));
        await agent.until(() => agent.count("turn.ended") > 1);
        expect(agent.said().toLowerCase()).toContain("ready");
      },
      timeout,
    );

    test(
      "remembers the conversation after it was closed",
      async () => {
        const first = await begin();
        first.session.send(message("Remember the word marzipan. Just say ok."));
        await first.until(() => first.count("turn.ended") > 0);
        const token = first.token();
        await first.session.close();
        const again = await begin({}, token);
        again.session.send(message("Which word did I ask you to remember?"));
        await again.until(() => again.count("turn.ended") > 0);
        expect(again.said().toLowerCase()).toContain("marzipan");
      },
      timeout,
    );

    test.if(provider.can.steer)(
      "takes a message in the middle of its work",
      async () => {
        const agent = await begin();
        agent.session.send(
          message(
            "Use the add tool three times, one call at a time: 1+1, 2+2, 3+3. Then say the sums.",
          ),
        );
        await agent.until(() => agent.calls.length > 0);
        agent.session.steer(
          message(
            "Change of plan: after this call, use the add tool once with 50+50, then stop using tools.",
          ),
        );
        await agent.until(() => agent.count("turn.ended") > 0);
        expect(agent.calls[0]).toBe(2);
        expect(agent.calls).toContain(100);
        expect(agent.calls).not.toContain(6);
        expect(agent.count("turn.ended")).toBe(1);
      },
      timeout,
    );

    test.if(provider.can.steer)(
      "never says it is done while a message is still unread",
      async () => {
        const agent = await begin();
        agent.session.send(message("Say one."));
        // The worst moment: its last words are out, and the turn is about to end.
        await agent.until(() => agent.count("said") > 0);
        agent.session.steer(message("Say the word pineapple."));
        await agent.until(() => agent.count("turn.ended") > 0);
        expect(agent.said().toLowerCase()).toContain("pineapple");
      },
      timeout,
    );

    test(
      "leaves nothing running when it is closed",
      async () => {
        const agent = await begin();
        agent.session.send(message("Say hello."));
        await agent.until(() => agent.count("said") > 0);
        await agent.session.close();
        const running = () =>
          agent.pids.filter((pid) => {
            try {
              process.kill(pid, 0);
              return true;
            } catch {
              return false;
            }
          });
        for (let i = 0; i < 80 && running().length > 0; i++)
          await Bun.sleep(100);
        expect(running()).toEqual([]);
      },
      timeout,
    );
  });
}
