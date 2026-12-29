/** A server in its own process with the scripted agent, so tests can kill it. Prints one line when it is ready. */
import { Context, Effect, Exit, Scope } from "effect";

import { makeServer, Server } from "../../src/server";
import { scripted } from "../scripted-provider";

const [data = "", url = ""] = process.argv.slice(2);
process.env.CHAT_STUDIO_PORTLESS = "off";
/** One short shot: these tests record many times, and a recording runs at the speed of a person. */
const script = [
  {
    id: "send",
    title: "Send",
    caption: "Send everything at once",
    actions: [
      { do: "click", on: "getByRole('button', { name: 'Send all' })" },
      { do: "wait", text: "All sent" },
    ],
  },
];
const agent = scripted(async ({ text }, stage) => {
  if (text.startsWith("app")) {
    const result = await stage.use("start_app", {
      name: "Ledger",
      command: text.slice(4).split(" @ ")[0],
      url: text.split(" @ ")[1],
      up_to: 10,
    });
    stage.say(result.text);
    for (let i = 0; i < 400 && !stage.signal.aborted; i++)
      await stage.ownTool("busy", async () => {
        await Bun.sleep(50);
        return true;
      });
    return;
  }
  for (let tries = 0; tries < 3 && !stage.signal.aborted; tries++) {
    await stage.use("open_window", { url });
    if (text === "rehearse") {
      for (let i = 0; i < 100 && !stage.signal.aborted; i++) {
        const seen = await stage.use("look", {});
        if (!seen.ok || seen.text.includes("closed by itself")) {
          stage.say(seen.text);
          break;
        }
      }
      continue;
    }
    const made = await stage.use("record", { title: "Ledger", steps: script });
    stage.say(made.ok ? "done" : made.text);
    if (made.ok) return;
  }
});
const scope = Effect.runSync(Scope.make());
const end = () =>
  void Effect.runPromise(Scope.close(scope, Exit.void)).then(() =>
    process.exit(0),
  );
process.on("SIGTERM", end);
// A test that ran out of time cannot stop it.
const parent = process.ppid;
setInterval(() => process.ppid !== parent && end(), 500);
const context = await Effect.runPromise(
  makeServer({
    identity: {
      name: `k-${process.pid}`,
      checkout: "/",
      data,
      host: "k.localhost",
      port: 0,
    },
    port: 0,
    providers: [agent],
    alone: true,
    stop: end,
  }).pipe(Effect.provideService(Scope.Scope, scope)),
);
console.log(JSON.stringify({ port: Context.get(context, Server).http.port }));
