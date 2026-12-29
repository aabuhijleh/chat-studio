import { expect, test } from "bun:test";
import { join } from "node:path";

import { chromium } from "playwright-core";

import { Chrome } from "../src/browser/chrome";
import { find } from "../src/os/resolver";
import { bench, scratch } from "./kit";
import { scripted } from "./scripted-provider";
import { studio } from "./studio";

const CTRL = 2;
const CTRL_SHIFT = 10;

// Chrome on a Mac leaves Ctrl to the system. control.test.ts has the same test with the Mac's keys.
test.skipIf(process.platform === "darwin")(
  "while you have control, the keys for select, cut, copy, paste and undo work with Ctrl",
  async () => {
    await using folder = scratch("keys");
    const { processes, log } = bench(folder.path);
    const chrome = await Chrome.start({
      stateFile: join(folder.path, "state.json"),
      processes,
      chat: "c",
      log,
      events: { windows() {}, lost() {} },
    });
    try {
      const window = await chrome.open(
        `data:text/html,<input autofocus value="old words">`,
      );
      const press = async (key: string, modifiers: number) => {
        for (const kind of ["down", "up"] as const)
          await window.input({
            type: "key",
            window: window.id,
            kind,
            key,
            code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
            modifiers,
          });
      };
      const type = (text: string) =>
        window.input({ type: "text", window: window.id, text });
      const value = () => window.page.locator("input").inputValue();
      await window.page.locator("input").focus();

      await press("a", CTRL);
      await type("new");
      expect(await value()).toBe("new");
      await press("z", CTRL);
      expect(await value()).toBe("old words");
      await press("z", CTRL_SHIFT);
      expect(await value()).toBe("new");
      await press("z", CTRL);
      await press("End", 0);
      await press("Backspace", CTRL);
      expect(await value()).toBe("old ");
      await press("a", CTRL);
      await press("x", CTRL);
      expect(await value()).toBe("");
      await press("v", CTRL);
      expect(await value()).toBe("old ");
      await press("ArrowLeft", CTRL);
      await type("very ");
      expect(await value()).toBe("very old ");
    } finally {
      await chrome.close();
      await processes.sweep(true);
    }
  },
);

test("while you have control, a paste in the page goes to the window, with Ctrl or with the Mac's key", async () => {
  let value = "";
  using app = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      if (request.method === "POST") value = await request.text();
      return new Response(
        `<title>Field</title><input autofocus oninput="fetch('/', { method: 'POST', body: this.value })">`,
        { headers: { "content-type": "text/html" } },
      );
    },
  });
  const agent = scripted(async (_message, stage) => {
    await stage.use("open_window", { url: app.url.href });
    for (let i = 0; i < 400 && !stage.signal.aborted; i++)
      await stage.use("look", {});
  });
  await using it = await studio([agent]);
  const { chat } = await it.call("chats.create", { text: "go" });
  await it.until(chat, (now) => JSON.stringify(now.items).includes("Field"));
  await it.call("chats.do", { chat, what: "takeControl" });
  await it.until(chat, "driving");
  await using browser = await chromium.launch({
    executablePath: find("chrome")!,
    headless: true,
  });
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  await page.goto(`${it.base}/chat/${chat}`);
  const window = page.getByRole("application");
  await window.focus();
  await page.evaluate(() => navigator.clipboard.writeText("two words"));
  await window.press("ControlOrMeta+V");
  for (let i = 0; i < 200 && !value; i++) await Bun.sleep(20);
  expect(value).toBe("two words");
}, 20_000);
