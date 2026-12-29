/**
 * Makes every picture and video in the README, the site and the docs, from the real app.
 *
 *   bun run media             Takes the pictures again. Uses the saved sessions.
 *   bun run media --again     Also asks the agent for new sessions. This uses your Claude plan.
 *
 * The sessions stay in .media, apart from your own chats. The sample project goes to /tmp/ledger.
 */
import { existsSync } from "node:fs";
import { cp, mkdir, rename } from "node:fs/promises";
import { join } from "node:path";

import {
  type ChatSummary,
  createClient,
  type Settings,
} from "@chat-studio/contracts";
import { find } from "@chat-studio/server/resolver";
import { type Browser, chromium, type Page } from "playwright-core";
import sharp from "sharp";

const ROOT = join(import.meta.dir, "../../..");
const HOME = join(ROOT, ".media");
const DOCS = join(ROOT, "docs/user/images");
const SITE = join(ROOT, "apps/marketing/src/media");
const PLAIN = join(ROOT, "apps/marketing/public/media");
const PROJECT = "/tmp/ledger";
const VIEW = { width: 1440, height: 900 };

const SESSIONS = {
  loop: {
    ask: `In @${PROJECT}, add an invoice for a new customer, then send every open invoice. End on the new totals.`,
    reply:
      "Zoom in on the three totals at the end, so people see them change. Keep the rest.",
  },
  light: {
    ask: `In @${PROJECT}, show how to find a customer and mark their invoice paid. Keep it under 12 seconds. Use the Paper look and a green cursor.`,
    reply: null,
  },
  drawn: {
    ask: `Draw an animation from scratch, about 12 seconds, without any app. It explains how Chat Studio makes a video, in three beats that flow into each other. 1: a chat message is typed: "Show how to send an invoice". 2: that message turns into an app window where a cursor clicks a button, with a small red recording dot. 3: the window becomes a finished video player with a play button, and a second message, "Zoom in there", makes the picture inside zoom in. Dark background, white and one blue accent, large and simple shapes, smooth movement, no small text.`,
    reply: null,
  },
} as const;
type Session = keyof typeof SESSIONS;

if (process.argv.includes("--again") && existsSync(HOME))
  // The old sessions are kept, in case the new ones are worse.
  await rename(HOME, `${HOME}-${Date.now()}`);
await Promise.all(
  [HOME, DOCS, SITE, PLAIN].map((folder) => mkdir(folder, { recursive: true })),
);
if (!existsSync(join(PROJECT, "package.json"))) {
  await cp(join(ROOT, "apps/test-app"), PROJECT, { recursive: true });
  const git = Bun.$.cwd(PROJECT);
  await git`git init -q -b main && git add -A && git -c user.name=Ledger -c user.email=ledger@example.com commit -qm "feat: start the ledger"`;
}

const server = Bun.spawn(
  [
    process.execPath,
    join(ROOT, "apps/server/src/main.ts"),
    "--json",
    "--with-parent",
    "--name",
    "main",
    "--port",
    "0",
  ],
  {
    env: {
      ...process.env,
      CHAT_STUDIO_HOME: HOME,
      CHAT_STUDIO_PORTLESS: "off",
    },
    stdout: "pipe",
    stderr: "inherit",
  },
);
let base = "";
for await (const part of server.stdout) {
  const text = new TextDecoder().decode(part);
  if (text.includes('"ready":true')) {
    base = (JSON.parse(text.trim().split("\n").at(-1)!) as { url: string }).url;
    break;
  }
}
if (!base) throw new Error("Chat Studio did not start");
base = base.replace(/\/$/, "");
const call = createClient(base);
const say = (text: string) => console.log(text);
const set = (change: Partial<Settings>) => call("settings.set", { change });

const browser: Browser = await chromium.launch({
  executablePath: find("chrome")!,
  headless: true,
});

async function open(path: string, view = VIEW): Promise<Page> {
  const page = await browser.newPage({
    viewport: view,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  await page.goto(base + path);
  await page.locator("main, aside").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
  return page;
}
async function shoot(page: Page, folder: string, name: string) {
  const picture = await page.screenshot();
  await sharp(picture)
    .webp({ quality: 88, smartSubsample: true })
    .toFile(join(folder, `${name}.webp`));
  say(`  ${name}.webp`);
}

/** Waits until the agent is done. A question from it ends the script, because nobody is here to answer. */
async function done(chat: string): Promise<ChatSummary> {
  for (;;) {
    const now = (await call("chats.list")).find(({ id }) => id === chat)!;
    if (now.turn === "question")
      throw new Error(`The agent asked something in chat ${chat}: ${now.now}`);
    if (now.turn === "yours") {
      if (now.videos.length === 0)
        throw new Error(`Chat ${chat} ended without a video`);
      return now;
    }
    await Bun.sleep(500);
  }
}

/** Catches the app at work: the windows beside the chat, and the small picture when they are closed. */
async function liveShots(chat: string) {
  const page = await open(`/chat/${chat}`);
  const isLive = (at: string) =>
    page.waitForFunction(
      (selector) => {
        const canvas = document.querySelector<HTMLCanvasElement>(selector);
        return (canvas?.width ?? 0) > 100;
      },
      at,
      { timeout: 240_000 },
    );
  await isLive("canvas");
  // The second window makes the better picture, and it is there while the agent fills in the form.
  await page
    .waitForFunction(() => document.querySelectorAll("canvas").length > 1, {
      timeout: 60_000,
    })
    .catch(() => {});
  await page.waitForTimeout(500);
  await shoot(page, DOCS, "live");
  await page.getByRole("button", { name: "Hide windows" }).click();
  await isLive("button canvas");
  await page.waitForTimeout(400);
  await shoot(page, DOCS, "mini");
  await page.close();
}

const chats = {} as Record<Session, string>;
const known = join(HOME, "sessions.json");
if (existsSync(known)) Object.assign(chats, await Bun.file(known).json());
async function make(name: Session) {
  const { ask, reply } = SESSIONS[name];
  say(`Asking for “${name}”…`);
  const { chat } = await call("chats.create", { text: ask });
  if (name === "loop") await liveShots(chat);
  await done(chat);
  if (reply) {
    await call("chats.send", { chat, text: reply, how: "steer" });
    await Bun.sleep(1000);
    await done(chat);
  }
  chats[name] = chat;
  await Bun.write(known, JSON.stringify(chats, null, 2));
  say(`“${name}” is done.`);
}
await set({ mode: "dark" });
await Promise.all(
  // The two about the sample app share its data, so they take turns.
  ([["loop", "light"], ["drawn"]] as Session[][]).map(async (names) => {
    for (const name of names) if (!chats[name]) await make(name);
  }),
);

say("Pictures");
for (const mode of ["dark", "light"] as const) {
  await set({ mode });
  const page = await open(`/chat/${chats.loop}`);
  // Your message, and the video that answers it.
  await page
    .getByText(SESSIONS.loop.reply)
    .last()
    .scrollIntoViewIfNeeded()
    .catch(() => {});
  await page.locator("section:has(video)").last().scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await shoot(page, SITE, `app-${mode}`);
  if (mode === "dark") await shoot(page, DOCS, "chat");
  await page.close();
}
await set({ mode: "dark" });
{
  const page = await open("/new");
  await page.locator("#composer-input").focus();
  await page.keyboard.insertText(SESSIONS.loop.ask);
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await shoot(page, DOCS, "new");
  await page.locator("#composer-input").fill("");
  await page.goto(`${base}/settings/look`);
  await page.waitForTimeout(1500);
  await shoot(page, DOCS, "look");
  await page.goto(`${base}/chat/${chats.light}`);
  await page.waitForTimeout(1200);
  await page.keyboard.press("Meta+Shift+Backspace");
  await page.getByRole("dialog").getByText("Disk space").waitFor();
  await page.waitForTimeout(400);
  await shoot(page, DOCS, "delete");
  await page.close();
}

say("Videos");
const videos = await call("videos.list", {});
const ffmpeg = find("ffmpeg")!;
/** Smaller, and ready to play before all of it is there. */
const publish = async (name: string, file: string, seconds: number) => {
  await Bun.$`${ffmpeg} -v error -y -i ${file} -vf scale=1600:-2:flags=lanczos -c:v libx264 -preset slow -crf 24 -pix_fmt yuv420p -c:a aac -aac_coder fast -b:a 96k -ac 2 -movflags +faststart ${join(PLAIN, `${name}.mp4`)}`;
  const still =
    await Bun.$`${ffmpeg} -v error -ss ${seconds} -i ${file} -frames:v 1 -f image2pipe -c:v png -`.arrayBuffer();
  await sharp(Buffer.from(still))
    .resize(1600)
    .webp({ quality: 84 })
    .toFile(join(SITE, `${name}.webp`));
  say(`  ${name}.mp4`);
};
const of = (name: Session) => videos.filter(({ chat }) => chat === chats[name]);
const loop = of("loop");
const newest = loop.find((video) => video.newest)!;
/** The video as it was when the reply was sent. */
const first = await (async () => {
  const events = await call("chats.log", { chat: chats.loop });
  const reply = events.findLastIndex(
    ({ event }) => event.type === "message.sent",
  );
  const made = events
    .slice(0, reply)
    .findLast(({ event }) => event.type === "video.made")!.event;
  if (made.type !== "video.made") throw new Error("There is no first video");
  return loop.find(
    ({ id, version }) => id === made.video.id && version === made.video.version,
  )!;
})();
/** The moment where the two differ most while the picture stands still, compared part by part. */
const change = await (async () => {
  const size = 64 * 36;
  const read = async ({ file, chapters, seconds }: (typeof loop)[number]) => {
    const bytes = new Uint8Array(
      await Bun.$`${ffmpeg} -v error -i ${file} -vf fps=4,scale=64:36,format=gray -f rawvideo -`.arrayBuffer(),
    );
    return chapters.map(({ at, label }, index) => {
      const [from, to] = [at, chapters[index + 1]?.at ?? seconds].map((time) =>
        Math.ceil(time * 4),
      ) as [number, number];
      return {
        label,
        from,
        frames: Array.from({ length: to - from }, (_, i) =>
          bytes.subarray((from + i) * size, (from + i + 1) * size),
        ).filter((frame) => frame.length === size),
      };
    });
  };
  const [old, now] = await Promise.all([read(first), read(newest)]);
  const apart = (a: Uint8Array, b: Uint8Array) =>
    a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0);
  let best = { before: 0, after: 0, score: -Infinity };
  for (const part of now) {
    const same = old.find(({ label }) => label === part.label);
    if (!same) continue;
    for (
      let i = 0;
      i + 1 < Math.min(same.frames.length, part.frames.length);
      i++
    ) {
      const score =
        apart(same.frames[i]!, part.frames[i]!) -
        3 * apart(part.frames[i]!, part.frames[i + 1]!);
      if (score > best.score)
        best = {
          before: (same.from + i) / 4,
          after: (part.from + i) / 4,
          score,
        };
    }
  }
  return best;
})();
await Bun.write(
  join(SITE, "sessions.json"),
  `${JSON.stringify(SESSIONS, null, 2)}\n`,
);
await Promise.all([
  publish("loop", first.file, first.seconds * 0.45),
  publish("before", first.file, change.before),
  publish("after", newest.file, change.after),
  ...(["light", "drawn"] as const).map((name) => {
    const [video] = of(name);
    return publish(name, video!.file, video!.seconds * 0.6);
  }),
]);
// These two are shown as pictures only.
for (const name of ["before", "after"])
  await Bun.file(join(PLAIN, `${name}.mp4`)).delete();

say("Share image");
{
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
  });
  const data = async (file: string, type: string) =>
    `data:${type};base64,${Buffer.from(await Bun.file(file).arrayBuffer()).toString("base64")}`;
  await page.setContent(`<style>
    body { margin: 0; height: 630px; overflow: hidden; background: #000; color: #fff; font: 600 58px/1.08 Inter, system-ui; letter-spacing: -0.035em; }
    .brand { display: flex; align-items: center; gap: 18px; padding: 56px 64px 0; font-size: 30px; letter-spacing: -0.02em }
    .brand img { width: 52px; border-radius: 6px; outline: 1px solid #333 }
    p { margin: 28px 64px 0; }
    .app { position: absolute; left: 64px; top: 322px; width: 1072px; border-radius: 14px; outline: 1px solid #333 }
  </style><div class="brand"><img src="${await data(join(ROOT, "assets/logo/logo.svg"), "image/svg+xml")}">Chat Studio</div>
  <p>Ask for a video.<br>An agent records your real app.</p>
  <img class="app" src="${await data(join(SITE, "app-dark.webp"), "image/webp")}">`);
  await page.waitForTimeout(400);
  await sharp(await page.screenshot())
    .png({ compressionLevel: 9, palette: true })
    .toFile(join(ROOT, "apps/marketing/public/share.png"));
  await page.close();
}

await browser.close();
server.kill("SIGTERM");
await server.exited;
say("Done.");
