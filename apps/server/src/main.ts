import { parseArgs } from "node:util";

import { Context, Effect, Exit, Scope } from "effect";

import { identify } from "./instance/instance";
import { CLI } from "./os/resolver";
import { messageOf } from "./refusal";
import { makeServer, Server } from "./server";

/**
 * Starts the server for whoever runs this program: a terminal, the CLI, or an app around it.
 *
 * With --json it prints one line when it is ready: {"ready":true,"url":…,"port":…}.
 * With --with-parent it ends when the program that started it ends.
 */
const { values } = parseArgs({
  options: {
    name: { type: "string" },
    data: { type: "string" },
    checkout: { type: "string" },
    port: { type: "string" },
    dev: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    "with-parent": { type: "boolean", default: false },
  },
});

const parent = process.ppid;
const scope = Effect.runSync(Scope.make());
let ending: Promise<void> | null = null;

/** Closes everything once, however many times and ways it is asked. */
function end(code = 0) {
  ending ??= (async () => {
    // Never hang on the way out: the next start cleans up what is left.
    const limit = setTimeout(() => process.exit(1), 15_000);
    await Effect.runPromise(Scope.close(scope, Exit.void)).catch(
      (error: unknown) => console.error(messageOf(error)),
    );
    clearTimeout(limit);
    process.exit(code);
  })();
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => end());

try {
  const identity = identify({
    ...(values.name && { name: values.name }),
    ...(values.data && { data: values.data }),
    ...(values.checkout && { checkout: values.checkout }),
    dev: values.dev,
  });
  const context = await Effect.runPromise(
    makeServer({
      identity,
      dev: values.dev,
      alone: true,
      stop: end,
      cli: `${process.execPath} ${CLI} --instance ${identity.name}`,
      ...(values.port !== undefined && { port: Number(values.port) }),
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  const server = Context.get(context, Server);
  const { http, log } = server;
  process.on("unhandledRejection", (error) =>
    log.error("A promise failed with nobody waiting for it", {
      error:
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    }),
  );
  process.on("uncaughtException", (error) =>
    log.error("An error reached the top", {
      error: error.stack ?? error.message,
    }),
  );
  if (values.json)
    console.log(
      JSON.stringify({
        ready: true,
        url: server.instance.url,
        port: http.port,
        pid: process.pid,
        name: identity.name,
        data: identity.data,
      }),
    );
  else {
    await server.named;
    console.log(
      `Chat Studio is running at ${server.instance.url}\nPress Ctrl+C to stop it.`,
    );
  }
  if (values["with-parent"])
    setInterval(() => process.ppid !== parent && end(), 500);
} catch (error) {
  const message = messageOf(error);
  if (values.json)
    console.log(JSON.stringify({ ready: false, problem: message }));
  else console.error(message);
  await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => {});
  process.exit(1);
}
