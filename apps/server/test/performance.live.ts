/** Checks the budgets below against the finished app with a lot of data. “bun run test:performance” runs it. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { createClient } from "@chat-studio/contracts";
import { type Browser, chromium, type Page } from "playwright-core";

import { processTable } from "../src/instance/processes";
import { find } from "../src/os/resolver";
import { ROOT, scratch, testApp } from "./kit";
import { scripted } from "./scripted-provider";
import { LONG, seed } from "./seed";
import { studio } from "./studio";

/** What this app promises. Times in milliseconds. Changing one is a decision, not a fix. */
export const BUDGET = {
  "Server is ready": 1000,
  "Page shows 5,000 chats": 1000,
  "Chat with 5,000 items opens": 400,
  "A typed letter is on screen, 95th percentile": 34,
  "Late frames while scrolling the sidebar, percent": 5,
  "Late frames while scrolling the long chat, percent": 5,
  "Rows on the page, of 5,000": 60,
  "Other rows changed by one chat's news": 0,
  "Live picture arrives, 95th percentile": 100,
  "Seconds to draw one second of 1080p video at 60 frames": 0.6,
  "Idle server, percent of one processor": 1,
  "Idle page, percent of one processor": 2,
  "Idle server memory, megabytes": 350,
  "Memory of the page, megabytes": 120,
};
const found: Partial<Record<keyof typeof BUDGET, number>> = {};
const check = (name: keyof typeof BUDGET, value: number) => {
  found[name] = Math.round(value * 100) / 100;
  expect({ name, value: found[name], fits: value <= BUDGET[name] }).toEqual({
    name,
    value: found[name],
    fits: true,
  });
};

const folder = scratch("speed");
let browser: Browser;
let page: Page;
let url: string;
let server: { pid: number; kill(): void; exited: Promise<number> };
const median = (list: number[]) =>
  list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]!;
const high = (list: number[]) =>
  list.toSorted((a, b) => a - b)[Math.floor(list.length * 0.95)]!;

beforeAll(async () => {
  const data = join(folder.path, "data");
  seed(data);
  await using app = await testApp();
  void app;
  const env = {
    ...process.env,
    CHAT_STUDIO_HOME: folder.path,
    CHAT_STUDIO_PORTLESS: "off",
  };
  const launch = async () => {
    const start = performance.now();
    const child = Bun.spawn(
      [
        process.execPath,
        join(ROOT, "apps/server/src/main.ts"),
        "--json",
        "--data",
        data,
        "--name",
        "speed",
        "--port",
        "0",
      ],
      { env, stdout: "pipe", stderr: "inherit" },
    );
    for await (const part of child.stdout) {
      const { port } = JSON.parse(new TextDecoder().decode(part)) as {
        port: number;
      };
      return { child, ms: performance.now() - start, port };
    }
    throw new Error("The server did not start.");
  };
  // The first start builds the page. Every later one uses it.
  const first = await launch();
  first.child.kill();
  await first.child.exited;
  const times: number[] = [];
  let last = await launch();
  times.push(last.ms);
  for (let i = 0; i < 2; i++) {
    last.child.kill();
    await last.child.exited;
    last = await launch();
    times.push(last.ms);
  }
  server = last.child;
  url = `http://127.0.0.1:${last.port}`;
  browser = await chromium.launch({
    executablePath: find("chrome")!,
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  check("Server is ready", median(times));
}, 50_000);
afterAll(async () => {
  console.log(
    Object.entries(BUDGET)
      .map(
        ([name, budget]) =>
          `${name.padEnd(52)} ${String(found[name as keyof typeof BUDGET] ?? "not measured").padStart(12)}   budget ${budget}`,
      )
      .join("\n"),
  );
  await browser?.close();
  server?.kill();
  await server?.exited;
  await folder[Symbol.asyncDispose]();
});

/** Waits until something is painted, and says when. The test is text, because the page's own policy forbids making code in it. */
const until = (test: string) =>
  page.evaluate<number>(
    `new Promise((resolve) => { const look = () => (${test}) ? requestAnimationFrame(() => resolve(performance.now())) : requestAnimationFrame(look); look(); })`,
  );

test("the page and the longest chat open fast", async () => {
  // Pinned, so its row stays at the top after it was opened once.
  await createClient(url)("chats.edit", { chat: LONG, pinned: true });
  const loads: number[] = [];
  for (let i = 0; i < 5; i++) {
    await page.goto(`${url}/new`);
    loads.push(
      await until("document.querySelectorAll('[data-chat-row]').length > 5"),
    );
  }
  check("Page shows 5,000 chats", median(loads));
  check(
    "Rows on the page, of 5,000",
    await page.locator("[data-chat-row]").count(),
  );
  const opens: number[] = [];
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => {
      (window as unknown as { began: number }).began = 0;
    });
    const from = await page.evaluate((id) => {
      const link = document.querySelector<HTMLAnchorElement>(
        `[data-chat-row="${id}"] a`,
      )!;
      const now = performance.now();
      link.click();
      return now;
    }, LONG);
    opens.push(
      (await until(
        "(() => { const all = document.querySelectorAll('[data-timeline] [data-index]'); const box = document.querySelector('[data-timeline]'); return all.length > 3 && box.scrollHeight - box.scrollTop - box.clientHeight < 80 })()",
      )) - from,
    );
    await page.goto(`${url}/new`);
    await until("document.querySelectorAll('[data-chat-row]').length > 5");
  }
  check("Chat with 5,000 items opens", median(opens));
}, 40_000);

test("typing keeps up, also in the longest chat", async () => {
  await page.goto(`${url}/chat/${LONG}`);
  await until("document.querySelector('#composer-input')");
  await page.locator("#composer-input").focus();
  await page.evaluate(() => {
    const times: number[] = [];
    (window as unknown as { times: number[] }).times = times;
    document
      .querySelector("#composer-input")!
      .addEventListener("beforeinput", (event) => {
        const at = event.timeStamp;
        requestAnimationFrame(() =>
          setTimeout(() => times.push(performance.now() - at)),
        );
      });
  });
  await page.keyboard.type(
    "Make the title a little larger, and zoom in when it publishes.",
    {
      delay: 25,
    },
  );
  check(
    "A typed letter is on screen, 95th percentile",
    high(
      await page.evaluate(
        () => (window as unknown as { times: number[] }).times,
      ),
    ),
  );
  await page.locator("#composer-input").fill("");
}, 20_000);

const scroll = (selector: string, step: number) =>
  page.evaluate(
    ({ selector, step }) =>
      new Promise<number>((resolve) => {
        const box =
          document
            .querySelector(selector)!
            .closest<HTMLElement>(".overflow-y-auto") ??
          document.querySelector<HTMLElement>(selector)!;
        const gaps: number[] = [];
        let last = performance.now();
        const run = (now: number) => {
          gaps.push(now - last);
          last = now;
          box.dispatchEvent(new WheelEvent("wheel", { deltaY: step }));
          box.scrollTop += step;
          if (gaps.length < 180) requestAnimationFrame(run);
          else
            resolve(
              (gaps.slice(5).filter((gap) => gap > 25).length /
                (gaps.length - 5)) *
                100,
            );
        };
        requestAnimationFrame(run);
      }),
    { selector, step },
  );

test("scrolling is smooth in both long lists", async () => {
  await page.goto(`${url}/chat/${LONG}`);
  await until(
    "document.querySelectorAll('[data-timeline] [data-index]').length > 3",
  );
  check(
    "Late frames while scrolling the sidebar, percent",
    await scroll("[data-chat-row]", 90),
  );
  check(
    "Late frames while scrolling the long chat, percent",
    await scroll("[data-timeline]", -90),
  );
}, 20_000);

test("news about one chat changes only its own row", async () => {
  await page.goto(`${url}/new`);
  await until("document.querySelectorAll('[data-chat-row]').length > 5");
  const rows = await page
    .locator("[data-chat-row]")
    .evaluateAll((all) =>
      all.map((each) => each.getAttribute("data-chat-row")!),
    );
  const target = rows[2]!;
  await page.evaluate(() => {
    const changed = new Set<string>();
    (window as unknown as { changed: Set<string> }).changed = changed;
    new MutationObserver((list) => {
      for (const { target } of list) {
        const row = (
          target instanceof Element ? target : target.parentElement
        )?.closest("[data-chat-row]");
        if (row) changed.add(row.getAttribute("data-chat-row")!);
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
  const call = createClient(url);
  for (let i = 0; i < 5; i++)
    await call("chats.edit", { chat: target, title: `New name ${i}` });
  await page.getByText("New name 4").first().waitFor();
  const changed = await page.evaluate(() => [
    ...(window as unknown as { changed: Set<string> }).changed,
  ]);
  expect(changed).toContain(target);
  // A renamed chat moves up, so rows that are new on the page do not count. The ones that stayed must be untouched.
  check(
    "Other rows changed by one chat's news",
    changed.filter((id) => id !== target && rows.includes(id)).length,
  );
}, 20_000);

test("it rests when nothing happens", async () => {
  await page.goto(`${url}/chat/${LONG}`);
  await until(
    "document.querySelectorAll('[data-timeline] [data-index]').length > 3",
  );
  await Bun.sleep(2500);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const busy = async () =>
    (await cdp.send("Performance.getMetrics")).metrics.find(
      ({ name }) => name === "TaskDuration",
    )!.value;
  const spent = async () => {
    const [text] = (await Bun.$`/bin/ps -o time= -p ${server.pid}`.text())
      .trim()
      .split("\n");
    const [minutes, seconds] = text!.split(":").map(Number);
    return minutes! * 60 + seconds!;
  };
  // A busy computer only ever adds to these numbers, so a high one is measured again.
  let [idlePage, idleServer] = [Infinity, Infinity];
  for (
    let i = 0;
    i < 3 &&
    (idlePage > BUDGET["Idle page, percent of one processor"] ||
      idleServer > BUDGET["Idle server, percent of one processor"]);
    i++
  ) {
    const [pageBefore, serverBefore] = [await busy(), await spent()];
    await Bun.sleep(10_000);
    idlePage = Math.min(idlePage, ((await busy()) - pageBefore) * 10);
    idleServer = Math.min(idleServer, ((await spent()) - serverBefore) * 10);
  }
  check("Idle page, percent of one processor", idlePage);
  check("Idle server, percent of one processor", idleServer);
  check(
    "Idle server memory, megabytes",
    (await processTable()).find(({ pid }) => pid === server.pid)!.bytes /
      1024 ** 2,
  );
  await cdp.send("HeapProfiler.collectGarbage");
  check(
    "Memory of the page, megabytes",
    (await cdp.send("Runtime.getHeapUsage")).usedSize / 1024 ** 2,
  );
}, 60_000);

/** Paints the time into its picture as a bar code, so a screen can tell how old what it shows is. */
const CLOCK = `<!doctype html><title>Clock</title><body style="margin:0"><canvas id=c width=1280 height=800></canvas><script>const g=c.getContext('2d');(function run(){const v=Date.now()%65536;g.fillStyle='#fff';g.fillRect(0,0,1280,800);g.fillStyle='#246';g.font='20px system-ui';for(let y=0;y<30;y++)g.fillText('Row '+y+' the quick brown fox jumps over 12,345.67 '.repeat(2),10,90+y*24);g.fillStyle='#000';for(let b=0;b<16;b++)if(v>>b&1)g.fillRect(b*40,0,40,40);requestAnimationFrame(run)})()</script>`;

test("the live picture is close behind the app, and drawing is faster than playing", async () => {
  using clock = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(CLOCK, { headers: { "content-type": "text/html" } }),
  });
  let drawing = 0;
  const agent = scripted(async (_, stage) => {
    await stage.use("open_window", { url: clock.url.href });
    for (let i = 0; i < 80; i++)
      await stage.ownTool("wait", async () => {
        await Bun.sleep(100);
        return true;
      });
    const start = performance.now();
    const made = await stage.use("draw_video", {
      title: "Speed",
      seconds: 10,
      html: "<style>body{margin:0;background:#0b1020;color:#fff;font:700 120px system-ui;display:grid;place-items:center;height:100vh}p{animation:a 10s both}@keyframes a{from{transform:translateX(-600px)}to{transform:translateX(600px)}}</style><p>Every number, traced</p>",
    });
    if (!made.ok) throw new Error(made.text);
    drawing = (performance.now() - start) / 10_000;
  });
  await using it = await studio([agent]);
  const { chat } = await it.call("chats.create", { text: "go" });
  const view = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await view.goto(`${it.base}/chat/${chat}`);
  await view.locator("canvas").first().waitFor();
  await Bun.sleep(800);
  const lags = await view.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const seen: number[] = [];
        let last = -1;
        const look = () => {
          const canvas = document.querySelector("canvas")!;
          const strip = canvas
            .getContext("2d")!
            .getImageData(
              0,
              Math.round(canvas.width / 64),
              canvas.width,
              1,
            ).data;
          let value = 0;
          for (let bit = 0; bit < 16; bit++)
            if (
              strip[Math.round(((bit * 40 + 20) * canvas.width) / 1280) * 4]! <
              128
            )
              value |= 1 << bit;
          if (value !== last)
            seen.push(((Date.now() % 65_536) - value + 65_536) % 65_536);
          last = value;
          if (seen.length < 150) requestAnimationFrame(look);
          else resolve(seen);
        };
        look();
      }),
  );
  check("Live picture arrives, 95th percentile", high(lags));
  await it.until(chat, (now) => now.run === null, 30);
  check("Seconds to draw one second of 1080p video at 60 frames", drawing);
}, 50_000);
