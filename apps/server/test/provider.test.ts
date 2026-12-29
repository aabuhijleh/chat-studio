import { providerSuite } from "./provider-suite";
import { scripted } from "./scripted-provider";

/** Follows the suite's own instructions, so the suite is tested without a real agent. */
providerSuite(
  "The scripted agent",
  scripted(async ({ text }, stage) => {
    for (const [, a, b] of text.matchAll(/(?:a=)?(\d+)(?: and b=|\+)(\d+)/g)) {
      const { text: sum } = await stage.use("add", {
        a: Number(a),
        b: Number(b),
      });
      if (stage.signal.aborted) return;
      stage.say(sum);
    }
    if (text.includes("`")) await stage.ownTool(text.split("`")[1]!);
    if (text.startsWith("Which word")) stage.say(stage.heard.join(" "));
    else stage.say(/Say (?:the word )?(\w+)/.exec(text)?.[1] ?? "ok");
  }),
  (models) => models[0]!,
  4000,
);
