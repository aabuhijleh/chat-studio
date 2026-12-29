import { existsSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";

import type { FromPage, LiveWindow } from "@chat-studio/contracts";
import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  chromium,
  type Page,
} from "playwright-core";

import type { Processes } from "../instance/processes";
import type { Log } from "../log";
import { need } from "../os/resolver";
import { messageOf, Refusal } from "../refusal";
import { type Blocked, isCounter, judge } from "./guard";

export const PAGE = { width: 1280, height: 800 };
const FLAGS = [
  // Only a real 2x screen makes the screencast sharp. An emulated one does not.
  "--force-device-scale-factor=2",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--hide-scrollbars",
  "--mute-audio",
  "--no-first-run",
  "--disable-features=Translate,MediaRouter,OptimizationHints",
];

export type Picture = {
  data: Buffer;
  at: number;
  width: number;
  height: number;
};
type Input = Exclude<FromPage, { type: "watch" } | { type: "drawn" }>;

const DESCRIBE = `(() => {
  window.__studioName = (el) => {
    const it = el?.closest?.('button,a,input,select,textarea,[role],[aria-label],label,td,th,li') ?? el;
    if (!it) return 'the page';
    const label = it.getAttribute?.('aria-label') || it.labels?.[0]?.innerText || it.placeholder || it.innerText || it.title || it.name || '';
    const role = it.getAttribute?.('role') || { A: 'link', BUTTON: 'button', INPUT: 'field', SELECT: 'list', TEXTAREA: 'field' }[it.tagName] || it.tagName.toLowerCase();
    return (label.trim().replace(/\\s+/g, ' ').slice(0, 60) ? '“' + label.trim().replace(/\\s+/g, ' ').slice(0, 60) + '” ' : '') + role;
  };
})()`;

/** One window of the app: a page, and the pictures of it. */
export class Window {
  title = "New window";
  closed = false;
  #size = { ...PAGE };

  constructor(
    readonly id: string,
    readonly page: Page,
    readonly cdp: CDPSession,
    readonly opener: Window | null,
    readonly openedAt: number,
  ) {}

  get size() {
    return this.#size;
  }
  async measure() {
    this.#size = await this.page
      .evaluate(() => ({ width: innerWidth, height: innerHeight }))
      .catch(() => this.#size);
    this.title =
      (await this.page.title().catch(() => "")) ||
      nameOfUrl(this.page.url()) ||
      this.title;
  }

  /** Sends a picture each time the page changes, until the returned function is called. Each caller gets its own. */
  async watch(
    options: { quality: number; width: number; everyFrame: number },
    seen: (picture: Picture) => void,
  ): Promise<() => Promise<void>> {
    const cdp = await this.page.context().newCDPSession(this.page);
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      seen({
        data: Buffer.from(data, "base64"),
        at: (metadata.timestamp ?? Date.now() / 1000) * 1000,
        width: metadata.deviceWidth,
        height: metadata.deviceHeight,
      });
    });
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: options.quality,
      maxWidth: options.width,
      maxHeight: options.width * 2,
      everyNthFrame: options.everyFrame,
    });
    return async () => {
      await cdp.send("Page.stopScreencast").catch(() => {});
      await cdp.detach().catch(() => {});
    };
  }

  async picture(
    quality = 70,
    scale: "css" | "device" = "css",
  ): Promise<Buffer> {
    return this.page.screenshot({
      type: "jpeg",
      quality,
      scale,
      timeout: 8000,
    });
  }

  /** Passes on what you do in the window while you have control. Returns what it was, for the agent. */
  async input(event: Input): Promise<string | null> {
    const at = (event: { x: number; y: number }) =>
      this.page
        .evaluate(
          ({ x, y }) =>
            (
              window as unknown as { __studioName(el: Element | null): string }
            ).__studioName(document.elementFromPoint(x, y)),
          event,
        )
        .catch(() => "the page");
    switch (event.type) {
      case "pointer": {
        const named = event.kind === "down" ? await at(event) : null;
        await this.cdp.send("Input.dispatchMouseEvent", {
          type:
            event.kind === "move"
              ? "mouseMoved"
              : event.kind === "down"
                ? "mousePressed"
                : "mouseReleased",
          x: event.x,
          y: event.y,
          button: event.kind === "move" ? "none" : event.button,
          buttons: event.kind === "up" ? 0 : 1,
          clickCount: event.clicks,
        });
        return named && `clicked ${named}`;
      }
      case "wheel":
        await this.cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: event.x,
          y: event.y,
          deltaX: event.dx,
          deltaY: event.dy,
        });
        return "scrolled";
      case "text":
        await this.cdp.send("Input.insertText", { text: event.text });
        // What you type may be a password, so only the place is passed on.
        return `typed in ${await this.focused()}`;
      case "key": {
        const code = KEYS[event.key];
        const plain = event.key.length === 1 && (event.modifiers & ~8) === 0;
        await this.cdp.send("Input.dispatchKeyEvent", {
          type:
            event.kind === "down"
              ? plain || event.key === "Enter"
                ? "keyDown"
                : "rawKeyDown"
              : "keyUp",
          key: event.key,
          code: event.code,
          modifiers: event.modifiers,
          ...(code && { windowsVirtualKeyCode: code }),
          ...(!code &&
            event.key.length === 1 && {
              windowsVirtualKeyCode: event.key.toUpperCase().charCodeAt(0),
            }),
          ...(event.kind === "down" && plain && { text: event.key }),
          ...(event.kind === "down" && {
            commands:
              EDITS[`${event.modifiers} ${event.key.toLowerCase()}`] ?? [],
          }),
          ...(event.kind === "down" && event.key === "Enter" && { text: "\r" }),
        });
        if (event.kind === "up") return null;
        return plain
          ? `typed in ${await this.focused()}`
          : ["Shift", "Meta", "Control", "Alt"].includes(event.key)
            ? null
            : `pressed ${event.key}`;
      }
    }
  }

  private focused() {
    return this.page
      .evaluate(() =>
        (
          window as unknown as { __studioName(el: Element | null): string }
        ).__studioName(document.activeElement),
      )
      .catch(() => "the page");
  }
}

const KEYS: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Delete: 46,
  " ": 32,
};

const [ALT, META, META_SHIFT] = [1, 4, 12];
/**
 * What these keys do in a text on a Mac. The system does that, and a window without a screen has none to do it.
 * On Linux Chrome itself knows the keys with Ctrl.
 */
const EDITS: Record<string, string[]> = {
  [`${META} a`]: ["selectAll"],
  [`${META} c`]: ["copy"],
  [`${META} x`]: ["cut"],
  [`${META} z`]: ["undo"],
  [`${META_SHIFT} z`]: ["redo"],
  [`${META} backspace`]: ["deleteToBeginningOfLine"],
  [`${ALT} backspace`]: ["deleteWordBackward"],
  [`${META} arrowleft`]: ["moveToBeginningOfLine"],
  [`${META} arrowright`]: ["moveToEndOfLine"],
  [`${META} arrowup`]: ["moveToBeginningOfDocument"],
  [`${META} arrowdown`]: ["moveToEndOfDocument"],
  [`${ALT} arrowleft`]: ["moveWordLeft"],
  [`${ALT} arrowright`]: ["moveWordRight"],
};

const nameOfUrl = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

export interface ChromeEvents {
  /** Windows opened, closed, changed title, or another one became active. */
  windows(): void;
  /** The browser is gone and nobody asked for that. */
  lost(): void;
}

/** The browser of one chat, with its windows. Started when first needed. */
export class Chrome {
  readonly windows = new Map<string, Window>();
  active: Window | null = null;
  /** Shared hosts you allowed in this chat. */
  readonly allowed = new Set<string>();
  /** You act for yourself, so your own requests are not judged. */
  personDrives = false;
  #blocked: Blocked[] = [];
  #dialogs: string[] = [];
  acceptDialogs = false;
  #count = 0;
  #closing = false;
  lastUsed = Date.now();

  private constructor(
    readonly browser: Browser,
    readonly context: BrowserContext,
    readonly stateFile: string,
    readonly events: ChromeEvents,
    readonly log: Log,
    readonly pid: number | null,
  ) {}

  static async start(options: {
    stateFile: string;
    processes: Processes;
    chat: string;
    log: Log;
    events: ChromeEvents;
    allowed?: Iterable<string>;
  }): Promise<Chrome> {
    const browser = await chromium.launch({
      executablePath: need("chrome"),
      headless: true,
      args: FLAGS,
      artifactsDir: options.processes.temporary,
      env: options.processes.env({ TMPDIR: options.processes.temporary }),
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    const pid = processInfo.find(({ type }) => type === "browser")?.id ?? null;
    if (pid)
      await options.processes.adopt(pid, {
        role: "browser",
        name: "Chrome",
        chat: options.chat,
      });
    const context = await browser.newContext({
      viewport: PAGE,
      deviceScaleFactor: 2,
      ignoreHTTPSErrors: true,
      serviceWorkers: "block",
      ...(existsSync(options.stateFile) && { storageState: options.stateFile }),
    });
    await context.addInitScript(DESCRIBE);
    const chrome = new Chrome(
      browser,
      context,
      options.stateFile,
      options.events,
      options.log,
      pid,
    );
    for (const host of options.allowed ?? []) chrome.allowed.add(host);
    // Before the first window. Without a guard there is no browser.
    try {
      await chrome.#guard(session);
    } catch (error) {
      await browser.close();
      throw error;
    }
    context.on("page", (page) => {
      chrome.#add(page).catch((error: unknown) => {
        // Some windows close in the instant they open. Then there is nothing to show.
        if (!page.isClosed() && browser.isConnected())
          options.log.warn("A window could not be followed", {
            chat: options.chat,
            error: messageOf(error),
          });
      });
    });
    browser.on("disconnected", () => {
      if (chrome.#closing) return;
      chrome.windows.clear();
      chrome.active = null;
      options.events.lost();
    });
    options.log.info("Browser started", { pid, version: browser.version() });
    return chrome;
  }

  readonly #adding = new Map<Page, Promise<Window>>();
  #add(page: Page): Promise<Window> {
    let adding = this.#adding.get(page);
    if (!adding) {
      adding = this.#prepare(page);
      this.#adding.set(page, adding);
    }
    return adding;
  }

  async #prepare(page: Page): Promise<Window> {
    const openedAt = Date.now();
    const opener = await page.opener().catch(() => null);
    const cdp = await this.context.newCDPSession(page);
    const parent = opener ? await this.#add(opener).catch(() => null) : null;
    const window = new Window(`w${++this.#count}`, page, cdp, parent, openedAt);
    page.on("dialog", (dialog) => {
      const accept = dialog.type() === "alert" || this.acceptDialogs;
      this.#dialogs.push(
        `A ${dialog.type()} said “${dialog.message().slice(0, 200)}”. It was ${accept ? "accepted" : "dismissed. To accept it, repeat the action with accept_dialogs"}.`,
      );
      void (accept ? dialog.accept() : dialog.dismiss()).catch(() => {});
    });
    page.on("close", () => {
      window.closed = true;
      this.windows.delete(window.id);
      if (this.active === window)
        this.active =
          window.opener && !window.opener.closed
            ? window.opener
            : ([...this.windows.values()].at(-1) ?? null);
      this.events.windows();
    });
    const refresh = async () => {
      await window.measure();
      this.events.windows();
    };
    page.on("domcontentloaded", () => void refresh());
    page.on("load", () => void refresh());
    // It may have closed while this was being set up, and then its close was never heard.
    if (page.isClosed()) throw new Refusal("The window closed as it opened.");
    this.windows.set(window.id, window);
    this.active = window;
    await page
      .waitForLoadState("domcontentloaded", { timeout: 15_000 })
      .catch(() => {});
    await refresh();
    return window;
  }

  /**
   * Stops the agent's writes to anything that is not on this computer. Reads go through untouched.
   * It covers the whole browser: a guard for each window would come too late for a form that opens a new one.
   */
  async #guard(cdp: CDPSession) {
    cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
      void (async () => {
        const blocked = this.personDrives
          ? null
          : await judge(request.method, request.url, this.allowed);
        if (!blocked) return cdp.send("Fetch.continueRequest", { requestId });
        if (!isCounter(blocked.host)) this.#blocked.push(blocked);
        return cdp.send("Fetch.failRequest", {
          requestId,
          errorReason: "BlockedByClient",
        });
      })().catch(() => {});
    });
    await cdp.send("Fetch.enable", {
      patterns: (["XHR", "Fetch", "Document", "Ping", "Other"] as const).map(
        (resourceType) => ({
          urlPattern: "*",
          resourceType,
          requestStage: "Request" as const,
        }),
      ),
    });
  }

  async open(url: string): Promise<Window> {
    const page = await this.context.newPage();
    const window = await this.#add(page);
    await this.go(window, url);
    return window;
  }

  async go(window: Window, url: string) {
    if (!/^(https?|about|file|data):/.test(url))
      throw new Refusal(
        `${url} is not a full address. Start it with http:// or https://.`,
        "invalid",
      );
    if (url.startsWith("file:"))
      throw new Refusal(
        "Files on this computer cannot be opened as a page. Serve them, or use draw_video.",
        "refused",
      );
    try {
      await window.page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
    } catch (error) {
      const problem = String(error);
      const why = /ERR_CONNECTION_REFUSED/.test(problem)
        ? "Nothing answers there. Is the app running?"
        : /ERR_NAME_NOT_RESOLVED/.test(problem)
          ? "That name leads nowhere."
          : /Timeout/.test(problem)
            ? "It did not load in 45 seconds."
            : (problem.split("\n")[0] ?? "");
      throw new Refusal(`${url} did not open. ${why}`, "failed");
    }
    await window.measure();
    this.active = window;
    this.events.windows();
  }

  /** Finds a window by its id or part of its title. Without a name, the active one. */
  find(name?: string): Window {
    if (!name) {
      if (!this.active)
        throw new Refusal(
          "No window is open. Use open_window first.",
          "missing",
        );
      return this.active;
    }
    const all = [...this.windows.values()];
    // Ids change between runs, and some apps give all their windows one title.
    const place =
      name === "first" ? all[0] : name === "newest" ? all.at(-1) : undefined;
    const found =
      place ??
      this.windows.get(name) ??
      all.find(
        (window) =>
          window.title.toLowerCase().includes(name.toLowerCase()) ||
          window.page.url().includes(name),
      );
    if (!found)
      throw new Refusal(
        `No window is called “${name}”. Use “first”, “newest”, part of a title or address, or an id. Open windows: ${all.map((window) => `${window.id} “${window.title}”`).join(", ") || "none"}.`,
        "missing",
      );
    return found;
  }

  focus(window: Window) {
    if (this.active === window) return;
    this.active = window;
    this.events.windows();
  }

  list(): LiveWindow[] {
    return [...this.windows.values()].map((window) => ({
      id: window.id,
      title: window.title,
      url: window.page.url(),
      opener:
        window.opener && !window.opener.closed ? window.opener.title : null,
      ...window.size,
      active: window === this.active,
    }));
  }

  /** What happened behind the agent's back since it last asked. */
  news(): string[] {
    const blocked = this.#blocked.splice(0);
    const hosts = [
      ...new Map(
        blocked.map((each) => [`${each.host} ${each.what}`, each]),
      ).values(),
    ].slice(0, 8);
    return [
      ...this.#dialogs.splice(0),
      ...hosts.map(({ host, reach, what }) =>
        reach === "production"
          ? `Stopped “${what}”. ${host} looks like production, and Chat Studio never writes there.`
          : reach === "nowhere"
            ? `Stopped “${what}”. No address was found for ${host}, so it is not clear where that goes.`
            : `Stopped “${what}”, because ${host} holds shared data. To write there, ask with allow_writes first.`,
      ),
    ];
  }

  /** Keeps cookies and sign-ins for the next time this chat needs the app. */
  async save() {
    const state = await this.context.storageState();
    await writeFile(`${this.stateFile}.new`, JSON.stringify(state), {
      mode: 0o600,
    });
    await rename(`${this.stateFile}.new`, this.stateFile);
  }

  async close() {
    if (this.#closing) return;
    this.#closing = true;
    await Promise.race([this.save(), Bun.sleep(2000)]).catch(() => {});
    await Promise.race([this.browser.close(), Bun.sleep(4000)]).catch(() => {});
    this.windows.clear();
    this.active = null;
  }
}
