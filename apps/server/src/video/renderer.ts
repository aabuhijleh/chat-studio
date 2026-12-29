import { type Browser, chromium, type Page } from "playwright-core";

import type { FilmInput } from "@chat-studio/film/page-input";
import page from "@chat-studio/film/page";

import type { Processes } from "../instance/processes";
import type { Log } from "../log";
import { need } from "../os/resolver";
import { Refusal } from "../refusal";

const BROWSERS = 3;
const TABS = 3;
const IDLE = 20_000;

/** What a page of one job may load. A drawn page is the agent's own work, so it gets nothing from outside. */
const CLOSED =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:";

interface Job {
  input?: FilmInput;
  /** The footage file of a window in a take. */
  footage?(take: string, window: string): string;
  html?: string;
}

/** Makes any moment of a page drawable: CSS animations, SVG animations, and the page's own seek(seconds). */
const DRAW = `(() => {
  const seen = new Set();
  window.__draw = async (seconds) => {
    for (const animation of document.getAnimations()) { if (!seen.has(animation)) { animation.pause(); seen.add(animation); } }
    for (const animation of seen) animation.currentTime = seconds * 1000;
    for (const svg of document.querySelectorAll('svg')) { if (svg.pauseAnimations) { svg.pauseAnimations(); svg.setCurrentTime(seconds); } }
    if (window.seek) await window.seek(seconds);
    await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
  };
})()`;

/** Draws pictures for every video, one job at a time: a job uses the whole computer. */
export class Renderer {
  #server: ReturnType<typeof Bun.serve> | null = null;
  #browsers: Promise<Browser[]> | null = null;
  readonly #jobs = new Map<string, Job>();
  #line: Promise<unknown> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #busy = 0;

  constructor(
    readonly processes: Processes,
    readonly log: Log,
  ) {}

  #serve() {
    this.#server ??= Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      development: false,
      routes: {
        "/film/*": page,
        "/film/:job/input.json": (request) => {
          const input = this.#jobs.get(request.params.job)?.input;
          return input
            ? Response.json(input)
            : new Response("Not found", { status: 404 });
        },
        "/film/:job/frame/:take/:window/:offset/:length": (request) => {
          const { job, take, window, offset, length } = request.params;
          const file = this.#jobs.get(job)?.footage?.(take, window);
          if (!file) return new Response("Not found", { status: 404 });
          return new Response(
            Bun.file(file).slice(
              Number(offset),
              Number(offset) + Number(length),
            ),
            {
              headers: {
                "content-type": "image/jpeg",
                "cache-control": "max-age=600, immutable",
              },
            },
          );
        },
        "/drawn/:job": (request) => {
          const html = this.#jobs.get(request.params.job)?.html;
          return html
            ? new Response(html, {
                headers: {
                  "content-type": "text/html; charset=utf-8",
                  "content-security-policy": CLOSED,
                },
              })
            : new Response("Not found", { status: 404 });
        },
      },
      fetch: () => new Response("Not found", { status: 404 }),
    });
    return this.#server;
  }

  #open(): Promise<Browser[]> {
    this.#browsers ??= Promise.all(
      Array.from({ length: BROWSERS }, async (_, index) => {
        const browser = await chromium.launch({
          executablePath: need("chrome"),
          headless: true,
          args: [
            "--disable-frame-rate-limit",
            "--disable-gpu-vsync",
            "--hide-scrollbars",
            "--mute-audio",
          ],
          artifactsDir: this.processes.temporary,
          env: this.processes.env({ TMPDIR: this.processes.temporary }),
          handleSIGINT: false,
          handleSIGTERM: false,
          handleSIGHUP: false,
        });
        const { processInfo } = await (
          await browser.newBrowserCDPSession()
        ).send("SystemInfo.getProcessInfo");
        const pid = processInfo.find(({ type }) => type === "browser")?.id;
        if (pid)
          await this.processes.adopt(pid, {
            role: "renderer",
            name: `Drawing ${index + 1}`,
          });
        browser.on("disconnected", () => {
          this.#browsers = null;
        });
        return browser;
      }),
    ).catch((error: unknown) => {
      this.#browsers = null;
      throw error;
    });
    return this.#browsers;
  }

  /** Runs one job after the ones before it, and closes the browsers when nothing has come for a while. */
  async run<T>(
    job: Job,
    signal: AbortSignal,
    work: (draw: Drawer) => Promise<T>,
  ): Promise<T> {
    const mine = this.#line.then(async () => {
      signal.throwIfAborted();
      if (this.#timer) clearTimeout(this.#timer);
      this.#busy++;
      const id = crypto.randomUUID();
      this.#jobs.set(id, job);
      const drawer = new Drawer(
        () => this.#open(),
        `${this.#serve().url.href}${job.html ? "drawn" : "film"}/${id}${job.html ? "" : "/"}`,
        signal,
        this.log,
      );
      try {
        return await work(drawer);
      } finally {
        await drawer.close();
        this.#jobs.delete(id);
        this.#busy--;
        if (this.#busy === 0)
          this.#timer = setTimeout(() => void this.close(), IDLE);
      }
    });
    this.#line = mine.catch(() => {});
    return mine;
  }

  async close() {
    if (this.#timer) clearTimeout(this.#timer);
    const browsers = await this.#browsers?.catch(() => []);
    this.#browsers = null;
    await Promise.all(
      (browsers ?? []).map((browser) =>
        Promise.race([browser.close(), Bun.sleep(3000)]).catch(() => {}),
      ),
    );
    await this.#server?.stop(true);
    this.#server = null;
  }
}

export class Drawer {
  #tabs: Promise<Page[]> | null = null;
  #size = { width: 0, height: 0 };

  constructor(
    readonly browsers: () => Promise<Browser[]>,
    readonly url: string,
    readonly signal: AbortSignal,
    readonly log: Log,
  ) {}

  /** What the page itself said went wrong. */
  readonly problems: string[] = [];

  async #open(width: number, height: number): Promise<Page[]> {
    if (
      this.#tabs &&
      this.#size.width === width &&
      this.#size.height === height
    )
      return this.#tabs;
    await this.close();
    this.#size = { width, height };
    this.#tabs = (async () => {
      const browsers = await this.browsers();
      return Promise.all(
        browsers.flatMap((browser) =>
          Array.from({ length: TABS }, async () => {
            const tab = await browser.newPage({ viewport: { width, height } });
            await tab.addInitScript(DRAW);
            tab.on("pageerror", (error) => this.problems.push(error.message));
            tab.on(
              "console",
              (message) =>
                message.type() === "error" &&
                this.problems.push(message.text()),
            );
            await tab.goto(this.url);
            if (this.url.includes("/film/"))
              await tab
                .waitForFunction(
                  () => document.documentElement.dataset.ready === "true",
                  undefined,
                  { timeout: 20_000 },
                )
                .catch(() => {
                  throw new Refusal(
                    `The video page did not start. ${this.problems[0] ?? ""}`,
                    "failed",
                  );
                });
            return tab;
          }),
        ),
      );
    })();
    return this.#tabs;
  }

  /** Draws `count` pictures and hands them over in order. */
  async frames(
    size: { width: number; height: number },
    count: number,
    timeOf: (frame: number) => number,
    take: (picture: Buffer, frame: number) => Promise<void> | void,
  ) {
    const tabs = await this.#open(size.width, size.height);
    const ready = new Map<number, Buffer>();
    let next = 0;
    let written = 0;
    let problem: unknown;
    let writing: Promise<void> = Promise.resolve();
    const flush = async () => {
      while (ready.has(written)) {
        const picture = ready.get(written)!;
        ready.delete(written);
        await take(picture, written);
        written++;
      }
    };
    await Promise.all(
      tabs.map(async (tab) => {
        const cdp = await tab.context().newCDPSession(tab);
        while (next < count && !problem && !this.signal.aborted) {
          // Pictures wait in memory until their turn, so do not run too far ahead.
          if (next - written > tabs.length * 6) {
            await Bun.sleep(2);
            continue;
          }
          const frame = next++;
          try {
            await tab.evaluate(
              (at) =>
                (
                  window as unknown as { __draw(at: number): Promise<void> }
                ).__draw(at),
              timeOf(frame),
            );
            const { data } = await cdp.send("Page.captureScreenshot", {
              format: "jpeg",
              quality: 95,
              optimizeForSpeed: true,
            });
            ready.set(frame, Buffer.from(data, "base64"));
            writing = writing.then(flush);
            writing.catch((error: unknown) => {
              problem ??= error;
            });
          } catch (error) {
            problem ??= error;
          }
        }
        await cdp.detach().catch(() => {});
      }),
    );
    await writing;
    this.signal.throwIfAborted();
    if (problem)
      throw problem instanceof Error
        ? problem
        : new Error("A picture could not be drawn.");
  }

  async close() {
    const tabs = await this.#tabs?.catch(() => []);
    this.#tabs = null;
    await Promise.all((tabs ?? []).map((tab) => tab.close().catch(() => {})));
  }
}
