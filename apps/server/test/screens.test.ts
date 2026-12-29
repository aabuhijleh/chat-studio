import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { Settings } from "@chat-studio/contracts";
import {
  type Browser,
  chromium,
  type Locator,
  type Page,
  type WebSocketRoute,
} from "playwright-core";

import type { Health } from "../src/agents/provider";
import { find } from "../src/os/resolver";
import { scratch, testApp } from "./kit";
import { scripted } from "./scripted-provider";
import { type Studio, studio } from "./studio";

setDefaultTimeout(40_000);
/** Set SHOTS to a folder to look at every screen yourself. */
const SHOTS = process.env.SHOTS;
const AXE = await Bun.file(
  Bun.resolveSync("axe-core/axe.min.js", import.meta.dir),
).text();

let app: Awaited<ReturnType<typeof testApp>>;
let it: Studio;
let browser: Browser;
let finished: string;
let asking: string;
const problems: string[] = [];

beforeAll(async () => {
  app = await testApp();
  const agent = scripted(async ({ text }, stage) => {
    if (text.startsWith("ask"))
      return void (await stage.use("ask", {
        question: "Which customer?",
        options: [
          { label: "Acme", detail: "The largest" },
          { label: "Cedar", detail: "A small one" },
        ],
      }));
    if (text.startsWith("quick")) return stage.say(`Read: ${text}`);
    await stage.use("plan", {
      title: "Send invoices",
      steps: ["Look", "Record"],
    });
    await stage.use("open_window", { url: app.url, why: "To see the app" });
    if (text.startsWith("work"))
      for (let i = 0; i < 2000 && !stage.signal.aborted; i++)
        await stage.ownTool("Waiting for you", async () => {
          await Bun.sleep(40);
          return true;
        });
    await stage.use("begin_step", { step: 2 });
    await stage.use("set_style", { cursor_shape: "star" });
    await stage.use("record", {
      title: "Invoices",
      steps: [
        {
          id: "send",
          title: "Send",
          caption: "One click sends them",
          actions: [
            { do: "click", on: "getByRole('button', { name: 'Send all' })" },
          ],
        },
      ],
    });
    stage.say("Here it is.");
  });
  it = await studio([agent], {
    settings: { videoSize: "1280×720", fps: "30" },
  });
  [finished, asking] = (await Promise.all(
    ["Show how to send invoices", "ask me"].map(
      async (text) => (await it.call("chats.create", { text })).chat,
    ),
  )) as [string, string];
  await it.until(finished, (now) => now.run === null, 30);
  await it.until(asking, "question");
  browser = await chromium.launch({
    executablePath: find("chrome")!,
    headless: true,
  });
  if (SHOTS) await mkdir(SHOTS, { recursive: true });
}, 60_000);
afterAll(async () => {
  await browser?.close();
  await it?.[Symbol.asyncDispose]();
  await app?.[Symbol.asyncDispose]();
});

/** What axe says about the page as it is now, in the light and in the dark theme. */
const inBothThemes = async (page: Page, server: Studio) => {
  const found: string[] = [];
  for (const mode of ["light", "dark"] as const) {
    await server.call("settings.set", { change: { mode } });
    await page.waitForFunction(
      (dark) => document.documentElement.classList.contains("dark") === dark,
      mode === "dark",
    );
    found.push(...(await serious(page)).map((each) => `${mode}: ${each}`));
  }
  return found;
};

async function open(
  path: string,
  view: { width: number; height: number } = { width: 1440, height: 900 },
  base = it.base,
): Promise<Page> {
  const page = await browser.newPage({ viewport: view });
  page.on(
    "console",
    (message) =>
      ["error", "warning"].includes(message.type()) &&
      problems.push(`${path}: ${message.text()}`),
  );
  page.on("pageerror", (error) => problems.push(`${path}: ${error.message}`));
  page.on(
    "requestfailed",
    (request) =>
      request.failure()?.errorText !== "net::ERR_ABORTED" &&
      problems.push(
        `${path}: ${request.url()} ${request.failure()?.errorText}`,
      ),
  );
  await page.goto(base + path);
  await page.locator("main, aside").first().waitFor();
  return page;
}
const serious = async (page: Page) => {
  // Something half faded has no contrast yet, and one fade can start another.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        ({ effect, playState }) =>
          playState !== "running" ||
          effect?.getComputedTiming().endTime === Infinity,
      ),
  );
  await page.evaluate(AXE);
  const found = await page.evaluate<{
    violations: {
      id: string;
      impact: string;
      nodes: { target: string[]; failureSummary: string }[];
    }[];
  }>(`axe.run(document, { resultTypes: ["violations"] })`);
  return found.violations
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(
      ({ id, nodes }) =>
        `${id}: ${nodes
          .slice(0, 3)
          .map(
            ({ target, failureSummary }) =>
              `${target.join(" ")} (${failureSummary.split("\n")[1]?.trim()})`,
          )
          .join("; ")}`,
    );
};

describe("every screen", () => {
  const screens = () => ({
    new: "/new",
    welcome: "/welcome",
    finished: `/chat/${finished}`,
    question: `/chat/${asking}`,
    gone: "/chat/nothing",
    ...Object.fromEntries(
      [
        "appearance",
        "shortcuts",
        "chat",
        "storage",
        "running",
        "agent",
        "apps",
        "logs",
        "look",
        "video",
        "voice",
      ].map((name) => [`settings-${name}`, `/settings/${name}`]),
    ),
  });
  for (const [look, change, view] of [
    ["dark", { mode: "dark" }, { width: 1440, height: 900 }],
    ["light", { mode: "light" }, { width: 1440, height: 900 }],
    ["narrow", { mode: "dark" }, { width: 390, height: 844 }],
  ] as [string, Partial<Settings>, { width: number; height: number }][])
    test(`${look}: loads, fits, and can be used by everyone`, async () => {
      await it.call("settings.set", { change });
      const found: string[] = [];
      await Promise.all(
        Object.entries(screens()).map(async ([name, path]) => {
          const page = await open(path, view);
          await page.waitForTimeout(700);
          if (SHOTS)
            await page.screenshot({ path: join(SHOTS, `${look}-${name}.png`) });
          const wide = await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          );
          if (wide > 0) found.push(`${name} is ${wide}px too wide`);
          for (const problem of await serious(page))
            found.push(`${name}: ${problem}`);
          await page.close();
        }),
      );
      expect(found).toEqual([]);
    });
});

test("with the keyboard only: ask, choose, answer, steer, pause, look back, stop and delete", async () => {
  await it.call("settings.set", { change: { mode: "dark" } });
  const page = await open("/new");
  const box = page.locator("#composer-input");
  await expect(
    box.evaluate((el) => el === document.activeElement),
  ).resolves.toBe(true);
  await page.keyboard.type("work on this");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/chat\/[0-9a-f-]{36}/);
  const chat = page.url().split("/").at(-1)!;
  await it.until(chat, (now) =>
    JSON.stringify(now.items).includes("Waiting for you"),
  );
  await page.keyboard.press("ControlOrMeta+.");
  await it.until(chat, "paused");
  await page.keyboard.press("ControlOrMeta+.");
  await it.until(chat, "working");
  // Single keys are shortcuts only outside the message box.
  await page.keyboard.type("t");
  expect((await it.state(chat)).hold).toBe("none");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await page.keyboard.press("[");
  await page.getByText("Looking back").waitFor();
  await page.keyboard.press("l");
  await page.getByText("Live", { exact: true }).waitFor();
  await page.keyboard.press("t");
  await it.until(chat, "driving");
  await page.keyboard.press("t");
  await it.until(chat, "working");
  await page.keyboard.press("/");
  await page.keyboard.type("quick after this");
  await page.keyboard.press("ControlOrMeta+Enter");
  await it.until(chat, (now) => now.queue.length === 1);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("stop the");
  await page.getByRole("option").first().waitFor();
  await page.keyboard.press("Enter");
  await it.until(chat, (now) => now.run === null);
  await page.keyboard.press("ControlOrMeta+Shift+Backspace");
  await page.getByRole("dialog").getByText("Disk space").waitFor();
  await page.getByRole("button", { name: "Keep it" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/new$/);
  expect((await it.call("chats.list")).some(({ id }) => id === chat)).toBe(
    false,
  );
  // Answer a question.
  await page.goto(`${it.base}/chat/${asking}`);
  await page.getByRole("button", { name: /Cedar/ }).focus();
  await page.keyboard.press("Enter");
  await it.until(asking, (now) => now.run === null);
  await page.close();
});

test("a second press means the opposite, also when older news comes in between", async () => {
  const { chat } = await it.call("chats.create", { text: "work on this" });
  await it.until(chat, (now) =>
    JSON.stringify(now.items).includes("Waiting for you"),
  );
  const page = await open(`/chat/${chat}`);
  const asks: string[] = [];
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/api/chats.do", async (route) => {
    asks.push((route.request().postDataJSON() as { what: string }).what);
    await held;
    await route.continue();
  });
  await page.getByText("Waiting for you").first().waitFor();
  await page.keyboard.press("ControlOrMeta+.");
  // The server has not heard of the pause, and says that the agent works.
  await it.call("chats.edit", { chat, title: "Older news" });
  await page.getByRole("heading", { name: "Older news" }).waitFor();
  await page.keyboard.press("ControlOrMeta+.");
  release();
  await it.until(chat, () => asks.length === 2);
  expect(asks).toEqual(["pause", "resume"]);
  await it.until(chat, "working");
  await it.call("chats.delete", { chat });
  await page.close();
});

test("paste, drop, a long text, and a path all end up in the message", async () => {
  const page = await open("/new");
  await page.locator("#composer-input").focus();
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 40;
    canvas.getContext("2d")!.fillRect(0, 0, 40, 40);
    const picture = await new Promise<Blob>((done) =>
      canvas.toBlob((blob) => done(blob!)),
    );
    const send = (
      type: "paste" | "drop",
      fill: (data: DataTransfer) => void,
    ) => {
      const data = new DataTransfer();
      fill(data);
      const target = document.querySelector("#composer-input")!;
      if (type === "drop")
        for (const name of ["dragenter", "dragover"])
          target.dispatchEvent(
            new DragEvent(name, {
              dataTransfer: data,
              bubbles: true,
              cancelable: true,
            }),
          );
      target.dispatchEvent(
        type === "paste"
          ? new ClipboardEvent("paste", {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            })
          : new DragEvent("drop", {
              dataTransfer: data,
              bubbles: true,
              cancelable: true,
            }),
      );
    };
    send("paste", (data) =>
      data.items.add(new File([picture], "image.png", { type: "image/png" })),
    );
    send("paste", (data) => data.setData("text/plain", "word ".repeat(2000)));
    send("drop", (data) =>
      data.items.add(
        new File(["a,b\n1,2"], "numbers.csv", { type: "text/csv" }),
      ),
    );
  });
  await page.getByLabel("Preview Pasted image.png").waitFor();
  await page
    .getByRole("button", { name: /^(?!Remove).*numbers\.csv/ })
    .waitFor();
  await page
    .getByRole("button", { name: /^(?!Remove).*Pasted text\.txt/ })
    .waitFor();
  await page.waitForFunction(
    () => !document.querySelector('[aria-busy="true"]'),
  );
  // A path that leads nowhere yet is no project, also when you rest in the middle of it.
  await page.keyboard.type("quick look at @/usr/bi");
  await Bun.sleep(500);
  await page.getByRole("option", { name: /\/usr\/bin/ }).waitFor();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/chat\//);
  const state = await it.until(
    page.url().split("/").at(-1)!,
    (now) => now.run === null,
  );
  const [first] = state.items;
  expect(
    first?.kind === "user" &&
      first.message.files?.map(({ name, kind }) => [name, kind]),
  ).toEqual([
    ["Pasted image.png", "image"],
    ["Pasted text.txt", "text"],
    ["numbers.csv", "text"],
  ]);
  expect(first?.kind === "user" && first.message.text).toContain("@/usr/bin");
  // A sent file opens large.
  await page.getByRole("button", { name: /^(?!Remove).*numbers\.csv/ }).click();
  await page.getByRole("dialog").getByRole("cell", { name: "2" }).waitFor();
  await page.close();
});

test("the video plays, a moment can be pointed at, and the small preview stands in for closed windows", async () => {
  const page = await open(`/chat/${finished}`);
  await page.getByRole("button", { name: "Play Invoices" }).click();
  await page.waitForFunction(
    () => (document.querySelector("video")?.currentTime ?? 0) > 0.4,
  );
  await page
    .locator("#composer-input")
    .evaluate((el) => (el as HTMLElement).blur());
  await page.keyboard.press("c");
  await page.getByText(/Invoices, at 0:0/).waitFor();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe(
    "composer-input",
  );
  const { chat } = await it.call("chats.create", {
    text: "work with the panel closed",
  });
  await page.goto(`${it.base}/chat/${chat}`);
  await page.getByRole("button", { name: "Hide windows" }).click();
  const small = page.getByRole("button", {
    name: /Show windows\. The agent is in Ledger/,
  });
  await small.waitFor();
  await page.waitForFunction(
    () => document.querySelector<HTMLCanvasElement>("button canvas")?.width,
  );
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "dark-mini.png") });
  await small.click();
  await page.getByRole("button", { name: "Take control" }).waitFor();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "dark-live.png") });
  await it.call("chats.do", { chat, what: "stop" });
  await page.close();
});

test("a mistake in one part of the page leaves the rest, and offers a way on", async () => {
  const page = await browser.newPage({ colorScheme: "dark" });
  await page.route("**/api/projects.find", (route) =>
    route.fulfill({ json: { ok: true, value: {} } }),
  );
  await page.goto(`${it.base}/new`);
  await page.locator("#composer-input").focus();
  await page.keyboard.type("look at @/usr/bi");
  await page.getByText("This part of the page stopped").waitFor();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "broken.png") });
  // The sidebar still works, and what you wrote is kept.
  await page.locator(`a[href="/chat/${finished}"]`).first().click();
  await page.locator("main video").first().waitFor();
  await page.unroute("**/api/projects.find");
  await page.goto(`${it.base}/new`);
  expect(await page.locator("#composer-input").inputValue()).toBe(
    "look at @/usr/bi",
  );
  await page.close();
});

// ── Choosing a model, and the first start ───────────────────────────────

const SIGNED_OUT: Health = { state: "signedOut", problem: "Signed out." };
const MISSING: Health = { state: "missing", problem: "Not here." };
const READY: Health = { state: "ready", problem: null };
const PAGE = "https://example.com/sign-in";
const model = (id: string, name: string, efforts: string[] = []) => ({
  id,
  name,
  detail: `What ${name} is good at`,
  efforts,
});

/** Two agents under their real names, so the page shows their logos. Each works until it is stopped. */
const twoAgents = (
  claude: Parameters<typeof scripted>[1] = {},
  codex: Parameters<typeof scripted>[1] = {},
) => {
  const work = async (_: unknown, { signal }: { signal: AbortSignal }) =>
    new Promise<void>((done) => signal.addEventListener("abort", () => done()));
  return [
    {
      ...scripted(work, { ...claude, id: "claude", name: "Claude" }),
      models: async () => [
        model("opus", "Opus", ["low", "high", "xhigh"]),
        model("haiku", "Haiku"),
      ],
    },
    {
      ...scripted(work, { ...codex, id: "codex", name: "Codex" }),
      models: async () => [
        model("astra", "Astra", ["low", "high", "ultra"]),
        model("sol", "Sol", ["low"]),
      ],
    },
  ];
};
const focused = (place: Locator) =>
  place.and(place.page().locator(":focus")).waitFor({ timeout: 5000 });

describe("the model picker", () => {
  let it: Studio;
  let codex = READY;
  const picker = (page: Page) => page.getByRole("button", { name: /^Model:/ });
  const popup = (page: Page) =>
    page.getByRole("dialog", { name: "Choose a model" });
  beforeAll(async () => {
    it = await studio(twoAgents({}, { health: () => codex }));
  });
  afterAll(() => it?.[Symbol.asyncDispose]());

  test("with the mouse: another agent, a model and its effort", async () => {
    const page = await open("/new", undefined, it.base);
    await picker(page).click();
    const box = popup(page);
    expect(
      await box
        .getByRole("option", { name: "Opus" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    await box.getByRole("button", { name: "Extra high" }).click();
    await page
      .getByRole("button", { name: "Model: Opus Extra high effort" })
      .waitFor();
    await box.getByRole("option", { name: "Haiku" }).hover();
    expect(await inBothThemes(page, it)).toEqual([]);
    await box.getByRole("button", { name: "Codex" }).click();
    expect(await box.getByRole("option").count()).toBe(2);
    await box.getByRole("option", { name: "Astra" }).click();
    await box.waitFor({ state: "hidden" });
    // This model has no such effort, so it starts with its own.
    await page
      .getByRole("button", { name: "Model: Astra", exact: true })
      .waitFor();
    await page.close();
  });

  test("with the keyboard: search every agent, look through the logos, and come back", async () => {
    const page = await open("/new", undefined, it.base);
    await picker(page).focus();
    await page.keyboard.press("Enter");
    const box = popup(page);
    const search = box.getByRole("combobox", { name: "Search models" });
    await focused(search);
    await page.keyboard.type("good so");
    await box.getByRole("option", { name: "Sol" }).waitFor();
    expect(await box.getByRole("option").count()).toBe(1);
    await page.keyboard.press("Enter");
    await box.waitFor({ state: "hidden" });
    expect(await picker(page).getAttribute("aria-label")).toBe("Model: Sol");
    await focused(picker(page));
    // From the search field to the logos, up to the other agent, and back.
    await page.keyboard.press("Enter");
    await focused(search);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowUp");
    await box.getByRole("option", { name: "Haiku" }).waitFor();
    // A letter searches from here too, and is no shortcut.
    await page.keyboard.press("k");
    expect(await search.inputValue()).toBe("k");
    await box.getByRole("option", { name: "Haiku" }).waitFor();
    await page.keyboard.press("Backspace");
    await box.getByRole("option", { name: "Opus" }).waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await box.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Model: Haiku" }).waitFor();
    await focused(picker(page));
    await page.keyboard.press("Enter");
    await focused(search);
    await page.keyboard.type("zebra");
    await box.getByText("Nothing matches “zebra”").waitFor();
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "hidden" });
    await focused(picker(page));
    expect(new URL(page.url()).pathname).toBe("/new");
    await page.close();
  });

  test("a chat at work keeps its agent, and one that is not ready leads to its setup", async () => {
    const { chat } = await it.call("chats.create", { text: "work" });
    await it.until(chat, "working");
    const page = await open(`/chat/${chat}`, undefined, it.base);
    await picker(page).click();
    const box = popup(page);
    await box.getByRole("option", { name: "Haiku" }).waitFor();
    expect(await box.getByRole("button", { name: "Codex" }).count()).toBe(0);
    await focused(box.getByRole("combobox", { name: "Search models" }));
    await page.keyboard.type("astra");
    await box.getByText("Nothing matches “astra”").waitFor();
    await it.call("chats.do", { chat, what: "stop" });
    // A saved choice that cannot work gives way to an agent that can.
    codex = SIGNED_OUT;
    await it.call("settings.set", {
      change: { agent: { provider: "codex", model: "sol", effort: null } },
    });
    await it.call("agents.list", { refresh: true });
    await page.goto(`${it.base}/new`);
    await page.getByRole("button", { name: "Model: Opus" }).click();
    await box.getByRole("button", { name: "Codex, not signed in" }).click();
    expect(await box.getByRole("option").count()).toBe(0);
    expect(await serious(page)).toEqual([]);
    await box.getByRole("link", { name: "Set up Codex" }).click();
    await page.getByRole("list", { name: "Set up Codex" }).waitFor();
    expect(new URL(page.url()).pathname).toBe("/welcome");
    await page.close();
  });
});

describe("the welcome page", () => {
  const heading = (page: Page) =>
    page.getByRole("heading", { name: /Welcome to Chat Studio/ });
  const start = (page: Page) =>
    page.getByRole("button", { name: "Start", exact: true });

  test("opens by itself only at the first start, and can be skipped", async () => {
    await using fresh = await studio(
      twoAgents({ health: () => MISSING }, { health: () => SIGNED_OUT }),
    );
    // A direct link opens what it says.
    const page = await open("/settings/agent", undefined, fresh.base);
    await page.getByRole("link", { name: "Set up Codex" }).waitFor();
    expect(await heading(page).count()).toBe(0);
    await page.goto(fresh.base);
    await heading(page).waitFor();
    await page.getByText("Not installed").waitFor();
    await page.getByText("Not signed in").waitFor();
    expect(await start(page).isDisabled()).toBe(true);
    expect(await inBothThemes(page, fresh)).toEqual([]);
    const saved = page.waitForResponse(/settings\.set/);
    await page.getByRole("button", { name: "Skip for now" }).click();
    await page.waitForURL(/\/new$/);
    await page.getByText("No agent is ready").waitFor();
    await page.getByRole("link", { name: "Set up an agent" }).waitFor();
    await saved;
    expect((await fresh.call("settings.get")).welcomed).toBe(true);
    await page.goto(fresh.base);
    await page.waitForURL(/\/new$/);
    // With chats there is nothing to welcome, whatever the setting says.
    await page.goto(it.base);
    await page.waitForURL(/\/chat\//);
    await page.close();
  });

  test("signs in with a code, says what went wrong, and starts", async () => {
    let health = SIGNED_OUT;
    await using fresh = await studio(
      twoAgents(
        {
          health: () => health,
          async signIn({ show, code }) {
            show({ url: PAGE, takesCode: true });
            if ((await code) !== "1234") throw new Error("That code is wrong.");
            health = READY;
          },
        },
        { health: () => MISSING },
      ),
    );
    const page = await open("/", undefined, fresh.base);
    let visits = 0;
    await page.context().route(`${PAGE}*`, (route) => {
      visits++;
      return route.fulfill({ contentType: "text/html", body: "Your code" });
    });
    const paste = async (code: string) => {
      const opened = page.waitForEvent("popup");
      await page
        .getByRole("link", { name: "Open example.com", exact: true })
        .click();
      const other = await opened;
      await other.getByText("Your code").waitFor();
      expect(await other.evaluate(() => window.opener === null)).toBe(true);
      await other.close();
      await page.getByRole("textbox", { name: "Code" }).fill(code);
      await page.keyboard.press("Enter");
    };
    await page.getByRole("button", { name: "Set up Claude" }).click();
    const steps = page.getByRole("list", { name: "Set up Claude" });
    await page
      .getByRole("link", { name: "Open example.com", exact: true })
      .waitFor();
    await focused(steps);
    // Nothing opens until you ask for it.
    expect(visits).toBe(0);
    expect(page.context().pages().length).toBe(1);
    expect(await steps.getByRole("listitem").allInnerTexts()).toHaveLength(3);
    expect(await serious(page)).toEqual([]);
    await paste("wrong");
    await page.getByRole("alert").getByText("That code is wrong.").waitFor();
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("alert").waitFor({ state: "hidden" });
    // The page may have the same address again, and then the code comes next at once.
    const box = page.getByRole("textbox", { name: "Code" });
    await box.fill(" 1234 ");
    await page.keyboard.press("Enter");
    await page.getByText("You are ready to start.").waitFor();
    await focused(start(page));
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/new$/);
    await page.getByRole("button", { name: "Model: Opus" }).waitFor();
    await page.close();
  });

  test("shows the install command first, then its words, and goes on to sign in", async () => {
    await using folder = scratch();
    const file = join(folder.path, "install.sh");
    const installer = (body: string) => writeFileSync(file, `${body}\n`);
    const done = join(folder.path, "installed");
    process.env.CHAT_STUDIO_FFMPEG = "/nowhere";
    await using fresh = await studio(
      twoAgents(
        { health: () => MISSING },
        {
          installs: `sh "${file}"`,
          health: () => (Bun.file(done).size > 0 ? SIGNED_OUT : MISSING),
          signIn: ({ show, signal }) => {
            show({ url: PAGE, takesCode: false });
            return new Promise((_, stop) =>
              signal.addEventListener("abort", () =>
                stop(new Error("stopped")),
              ),
            );
          },
        },
      ),
    );
    try {
      const page = await open("/welcome?agent=codex", undefined, fresh.base);
      const steps = page.getByRole("list", { name: "Set up Codex" });
      await steps.getByText(`sh "${file}"`).waitFor();
      expect((await fresh.call("agents.list", {}))[1]?.setup).toBeNull();
      const press = (name: string) =>
        page.getByRole("button", { name, exact: true }).click();
      installer(`echo "No network" >&2; exit 1`);
      await press("Install Codex");
      await page.getByRole("alert").getByText("No network").waitFor();
      installer(`echo "Unpacking codex"; sleep 30`);
      await press("Try again");
      await steps.getByText("Unpacking codex").waitFor();
      expect(await serious(page)).toEqual([]);
      await press("Cancel setting up Codex");
      await steps.waitFor({ state: "hidden" });
      const again = page.getByRole("button", { name: "Set up Codex" });
      await again.waitFor();
      await focused(again);
      installer(`echo yes > "${done}"`);
      await again.click();
      await press("Install Codex");
      await steps.getByRole("link", { name: "Open example.com" }).waitFor();
      // No code here, so there is no step for one.
      expect(await steps.getByRole("listitem").count()).toBe(2);
      // A program that is missing says how to get it, and is found when you come back.
      const programs = page.getByRole("region", { name: "Programs" });
      await programs.getByText("brew install ffmpeg").waitFor();
      delete process.env.CHAT_STUDIO_FFMPEG;
      await page.evaluate(() => dispatchEvent(new Event("focus")));
      await programs.getByText("Not found").waitFor({ state: "hidden" });
      await page.close();
    } finally {
      delete process.env.CHAT_STUDIO_FFMPEG;
    }
  });

  test("never offers an address that is no web page", async () => {
    await using fresh = await studio(twoAgents({ health: () => SIGNED_OUT }));
    const known = await fresh.call("agents.list", {});
    const page = await browser.newPage();
    await page.route("**/api/agents.list", (route) =>
      route.fulfill({
        json: {
          ok: true,
          value: known.map((agent) =>
            agent.id === "claude"
              ? {
                  ...agent,
                  setup: {
                    at: "browser",
                    url: "javascript:alert(1)",
                    takesCode: false,
                  },
                }
              : agent,
          ),
        },
      }),
    );
    await page.goto(`${fresh.base}/welcome?agent=claude`);
    await page
      .getByRole("alert")
      .getByText(/not safe to open/)
      .waitFor();
    expect(await page.locator('a[href^="javascript"]').count()).toBe(0);
    await page.close();
  });
});

describe("a new version", () => {
  const release = (version: string, body: string) => ({
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    published_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    body,
  });
  const NOTES =
    "### Features\n\n* add a dark theme ([abc1234](https://x))\n* record two windows side by side\n\n### Bug Fixes\n\n* captions no longer overlap";
  const HUGE = Array.from({ length: 30 }, (_, i) =>
    release(
      `0.${30 - i}.0`,
      `### ⚠ BREAKING CHANGES\n\n* chats move to a new folder\n\n### Features\n\n* ${"a very long change that goes on and on ".repeat(20)}\n* ${"unbroken".repeat(60)}\n${Array.from({ length: 400 }, (_, n) => `* change number ${n}`).join("\n")}`,
    ),
  );
  /** A server that finds these versions on GitHub. */
  const withReleases = async (releases: unknown[]) => {
    const github = Bun.serve({
      port: 0,
      fetch: () => Response.json(releases),
    });
    const server = await studio([], {
      settings: { welcomed: true },
      updates: {
        feed: String(github.url),
        version: "0.1.0",
        root: "/u/.bun/install/global/node_modules/chat-studio",
        works: true,
      },
    });
    return {
      server,
      async [Symbol.asyncDispose]() {
        await server[Symbol.asyncDispose]();
        await github.stop(true);
      },
    };
  };
  const shot = async (page: Page, name: string) => {
    if (SHOTS)
      await page.screenshot({ path: join(SHOTS, `update-${name}.png`) });
  };
  const arrow = (page: Page) =>
    page.getByRole("button", { name: /^Update available/ });
  const popup = (page: Page) =>
    page.getByRole("dialog", { name: "Update available" });

  test("is offered, shows what is new, and can wait until the next one", async () => {
    await using it = await withReleases([release("0.2.0", NOTES)]);
    const { server } = it;
    const page = await open("/new", undefined, server.base);
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await arrow(page).waitFor();
    await shot(page, "arrow");
    await arrow(page).focus();
    await page.keyboard.press("Enter");
    await popup(page).getByText("Add a dark theme").waitFor();
    await popup(page).getByText("0.2.0 · 3h ago").waitFor();
    // A second Enter copies the command, and never puts the update off.
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("aria-label") ===
        "Copy the command",
    );
    expect(await inBothThemes(page, server)).toEqual([]);
    await shot(page, "small");
    await popup(page).getByRole("button", { name: "Copy the command" }).click();
    await popup(page).getByRole("button", { name: "Copied" }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "bun add -g chat-studio@latest && chat-studio open",
    );
    await popup(page).getByRole("button", { name: "Later" }).click();
    await arrow(page).waitFor({ state: "detached" });
    // It is saved on the server, so every browser knows.
    for (
      let i = 0;
      i < 100 && !(await server.call("settings.get")).laterUpdate;
      i++
    )
      await Bun.sleep(20);
    await page.goto(`${server.base}/settings/running`);
    await page.getByText("0.2.0 is available.").waitFor();
    await page.getByText("Add a dark theme").waitFor();
    expect(await serious(page)).toEqual([]);
    await shot(page, "settings");
    await page.goto(`${server.base}/new`);
    await page.getByRole("link", { name: /Settings/ }).waitFor();
    expect(await arrow(page).count()).toBe(0);
    await server.call("settings.set", { change: { laterUpdate: "0.1.5" } });
    await arrow(page).waitFor();
    await page.close();
  });

  for (const [name, view] of [
    ["wide", { width: 1440, height: 900 }],
    ["short", { width: 1024, height: 400 }],
    ["phone", { width: 390, height: 844 }],
  ] as const)
    test(`${name}: a huge list fits, scrolls, and never hides the buttons`, async () => {
      await using it = await withReleases(HUGE);
      const page = await open("/new", view, it.server.base);
      if (view.width < 900)
        await page.getByRole("button", { name: "Show chats" }).click();
      await arrow(page).click();
      const box = popup(page);
      await box.getByRole("button", { name: "Copy the command" }).waitFor();
      expect(await serious(page)).toEqual([]);
      await shot(page, `huge-${name}`);
      for (const part of [
        box,
        box.getByRole("button", { name: "Copy the command" }),
        box.getByRole("button", { name: "Later" }),
        box.getByRole("heading", { name: "Update available" }),
      ]) {
        const { x, y, width, height } = (await part.boundingBox())!;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + width).toBeLessThanOrEqual(view.width);
        expect(y + height).toBeLessThanOrEqual(view.height);
      }
      const list = box
        .getByRole("region", { name: "What is new" })
        .locator("[data-slot=scroll-area-viewport]");
      const size = await list.evaluate((el) => ({
        wide: el.scrollWidth - el.clientWidth,
        tall: el.scrollHeight > el.clientHeight,
      }));
      expect(size).toEqual({ wide: 0, tall: true });
      await list.focus();
      await page.keyboard.press("End");
      const last = box.getByRole("link", { name: "Older versions on GitHub" });
      await page.waitForFunction(
        (el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
        await list.elementHandle(),
      );
      await last.waitFor();
      await shot(page, `huge-${name}-end`);
      // A press inside does not close the sidebar under it.
      await box.getByRole("heading", { name: "Update available" }).click();
      expect(await box.isVisible()).toBe(true);
      await page.close();
    });

  test("without notes there is still a way to read about it", async () => {
    await using it = await withReleases([release("0.2.0", "")]);
    const page = await open("/new", undefined, it.server.base);
    await arrow(page).click();
    await popup(page)
      .getByRole("link", { name: "See what is new on GitHub" })
      .waitFor();
    await shot(page, "empty");
    await page.close();
  });

  test("after the update an open page loads again, once, and only when nothing gets lost", async () => {
    let version = "0.1.0";
    const page = await browser.newPage();
    const lines = new Set<WebSocketRoute>();
    await page.routeWebSocket("**/api/live", (line) => {
      lines.add(line);
      const server = line.connectToServer();
      server.onMessage((message) => {
        const heard =
          typeof message === "string"
            ? (JSON.parse(message) as {
                type: string;
                instance?: { version: string };
              })
            : null;
        if (heard?.type !== "hello") return line.send(message);
        heard.instance!.version = version;
        line.send(JSON.stringify(heard));
      });
    });
    let loads = 0;
    page.on("load", () => loads++);
    await page.goto(`${it.base}/new`);
    const box = page.locator("#composer-input");
    await box.fill("half a thought");
    await page.locator("input[type=file]").setInputFiles({
      name: "a.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("a"),
    });
    await page.getByText("a.txt").first().waitFor();
    version = "0.2.0";
    const [first] = lines;
    await first!.close();
    await page.waitForTimeout(2500);
    expect(loads).toBe(1);
    await page.getByRole("button", { name: /Remove a\.txt/ }).click();
    await page.waitForEvent("load");
    await page.waitForTimeout(1500);
    expect(loads).toBe(2);
    expect(await box.inputValue()).toBe("half a thought");
    await page.close();
  });
});

test("nothing went wrong in the console", () => {
  expect(problems).toEqual([]);
});

test("a message sent just before the page goes away arrives, and arrives once", async () => {
  await using it = await studio([
    scripted(async ({ text }, stage) => stage.say(`Read: ${text}`)),
  ]);
  const { chat } = await it.call("chats.create", { text: "hello" });
  await it.until(chat, (now) => now.run === null);
  const context = await browser.newContext();
  const count = async (text: string) =>
    (await it.events(chat)).filter(
      ({ event }) =>
        event.type === "message.sent" && event.message.text === text,
    ).length;
  const page = await context.newPage();
  await page.goto(`${it.base}/chat/${chat}`);
  const box = page.locator("#composer-input");

  // The request never leaves.
  await page.route("**/api/chats.send", () => {});
  await box.fill("one");
  await box.press("Enter");
  await page.waitForFunction(() =>
    localStorage.getItem("chat-studio:outbox")?.includes("one"),
  );
  await page.unroute("**/api/chats.send");
  await page.reload();
  await it.until(chat, (now) =>
    JSON.stringify(now.items).includes("Read: one"),
  );
  expect(await count("one")).toBe(1);

  // The server took it, and the answer got lost.
  await page.route("**/api/chats.send", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await box.fill("two");
  await box.press("Enter");
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLTextAreaElement>("#composer-input")?.value ===
      "two",
  );
  await page.unroute("**/api/chats.send");
  await box.press("Enter");
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLTextAreaElement>("#composer-input")?.value ===
      "",
  );
  await it.until(chat, (now) => now.run === null);
  expect(await count("two")).toBe(1);
});

test("after a lost connection the page shows what it missed, over one new line", async () => {
  const { chat } = await it.call("chats.create", { text: "quick one" });
  await it.until(chat, (now) => now.run === null);
  const page = await browser.newPage();
  const lines = new Set<WebSocketRoute>();
  await page.routeWebSocket("**/api/live", (line) => {
    lines.add(line);
    line.connectToServer();
  });
  await page.goto(`${it.base}/chat/${chat}`);
  await page.getByText("Read: quick one").first().waitFor();
  const [first] = lines;
  lines.clear();
  await Promise.all([
    first!.close(),
    it.call("chats.send", { chat, text: "quick two" }),
  ]);
  await page.getByText("Read: quick two").first().waitFor();
  expect(lines.size).toBe(1);
  await page.close();
});
