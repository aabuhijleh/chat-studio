import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import type { SystemShape } from "../src/os/system";
import { find } from "../src/os/resolver";
import { sound, testApp } from "./kit";
import { scripted } from "./scripted-provider";
import { studio } from "./studio";

const KEY = "sk-or-test-0123456789";
const asked: {
  input: string;
  voice: string;
  speed: number;
  auth: string | null;
}[] = [];
let router: ReturnType<typeof Bun.serve>;
let tone: Uint8Array<ArrayBuffer>;

/** Stands in for OpenRouter, with the same paths and fields as its public specification. */
beforeAll(async () => {
  tone = new Uint8Array(
    await Bun.$`${find("ffmpeg")} -v error -f lavfi -i sine=frequency=330:duration=4 -f mp3 pipe:1`
      .quiet()
      .arrayBuffer(),
  );
  router = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/models": () =>
        Response.json({
          data: [
            {
              id: "elevenlabs/eleven-v4",
              name: "Eleven v4",
              supported_voices: ["ada", "bo"],
              architecture: { output_modalities: ["speech"] },
            },
            {
              id: "x/chat",
              name: "Chat",
              architecture: { output_modalities: ["text"] },
            },
          ],
        }),
      "/audio/speech": {
        POST: async (request) => {
          const { input, voice, speed } = (await request.json()) as {
            input: string;
            voice: string;
            speed: number;
          };
          const auth = request.headers.get("authorization");
          if (auth !== `Bearer ${KEY}`)
            return Response.json(
              { error: { message: "No auth" } },
              { status: 401 },
            );
          asked.push({ input, voice, speed, auth });
          return new Response(tone, {
            headers: { "content-type": "audio/mpeg" },
          });
        },
      },
    },
  });
  process.env.CHAT_STUDIO_OPENROUTER = router.url.href.replace(/\/$/, "");
});
afterAll(async () => {
  delete process.env.CHAT_STUDIO_OPENROUTER;
  await router.stop(true);
});

test("a voice speaks at the start of its shot, the shot waits for it, and the same words are paid for once", async () => {
  const secrets = new Map<string, string>();
  const system: SystemShape = {
    reveal: async () => {},
    openUrl: async () => {},
    chooseFolder: async () => null,
    notify: async () => {},
    login: {
      status: async () => ({ on: false, problem: null }),
      set: async () => {},
    },
    readSecret: async (name) => secrets.get(name) ?? null,
    writeSecret: async (name, value) =>
      void (value === null ? secrets.delete(name) : secrets.set(name, value)),
  };
  await using app = await testApp();
  const steps = [
    {
      id: "open",
      title: "Open",
      caption: "",
      narration: "This is the ledger.",
      actions: [
        { do: "hover", on: "getByRole('button', { name: 'New invoice' })" },
      ],
    },
    {
      id: "send",
      title: "Send",
      caption: "",
      narration: "One click sends them.",
      actions: [
        { do: "click", on: "getByRole('button', { name: 'Send all' })" },
      ],
    },
  ];
  const results: string[] = [];
  const agent = scripted(async ({ text }, stage) => {
    expect(stage.options.instructions).toContain("Narration is on");
    await stage.use("open_window", { url: app.url });
    if (text === "first")
      results.push(
        (await stage.use("record", { title: "Ledger", steps })).text,
      );
    else
      results.push(
        (
          await stage.use("edit_video", {
            video: "ledger",
            change: "New words",
            shots: [{ shot: "send", narration: "They are sent." }],
          })
        ).text,
      );
  });
  await using it = await studio([agent], {
    system,
    settings: {
      narrate: true,
      videoSize: "1280×720",
      fps: "30",
      voice: "bo",
      voiceModel: "elevenlabs/eleven-v4",
      voiceSpeed: 110,
    },
  });
  expect(await it.call("voice.status")).toMatchObject({
    hasKey: false,
    models: [{ id: "elevenlabs/eleven-v4", voices: ["ada", "bo"] }],
  });
  // Without a key the agent hears what is missing, in words it can pass on.
  const { chat } = await it.call("chats.create", { text: "first" });
  await it.until(chat, (now) => now.run === null, 30);
  expect(results[0]).toContain("Add one in Settings, under Voice");
  await it.call("voice.setKey", { key: KEY });
  await it.call("chats.send", { chat, text: "first" });
  const state = await it.until(
    chat,
    (now) => now.run === null && now.videos.length === 1,
    30,
  );
  const [video] = state.videos;
  expect(video).toMatchObject({ narrated: true });
  expect(asked.map(({ input, voice, speed }) => [input, voice, speed])).toEqual(
    [
      ["This is the ledger.", "bo", 1.1],
      ["One click sends them.", "bo", 1.1],
    ],
  );
  // Each sentence lasts four seconds, so each shot does too.
  expect(video!.chapters[1]!.at).toBeGreaterThan(4.4);
  const track = await sound(
    join(it.data, "chats", chat, "videos/ledger/v1/video.mp4"),
  );
  const loud = (from: number, to: number) =>
    Math.sqrt(
      track
        .slice(from * 44_100, to * 44_100)
        .reduce((sum, value) => sum + value * value, 0) /
        ((to - from) * 44_100),
    );
  const second = video!.chapters[1]!.at;
  expect(loud(0.6, 3.8)).toBeGreaterThan(0.04);
  expect(loud(4.32, second)).toBeLessThan(0.01);
  expect(loud(second + 0.5, second + 3.8)).toBeGreaterThan(0.04);
  await it.call("chats.send", { chat, text: "change" });
  await it.until(chat, (now) => now.videos.length === 2, 30);
  expect(asked.map(({ input }) => input).slice(2)).toEqual(["They are sent."]);
  // The key is nowhere in the data folder.
  expect(
    (await Bun.$`grep -rl ${KEY} ${it.data}`.nothrow().text()).trim(),
  ).toBe("");
}, 60_000);
