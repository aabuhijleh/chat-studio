/**
 * Walks the built site as a visitor and a search engine would. Fails on a broken link or anchor,
 * a console error, a serious accessibility problem, a page that is too wide, or missing page details.
 *
 * SHOTS=<folder> also saves a picture of every page.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { find } from "@chat-studio/server/resolver";
import { chromium, type Page } from "playwright-core";
import sharp from "sharp";

import { ADDRESS } from "../../../site.config";
import { serve } from "./serve";

const SHOTS = process.env.SHOTS;
const AXE = await Bun.file(
  Bun.resolveSync("axe-core/axe.min.js", import.meta.dir),
).text();
const server = serve(0);
const base = server.url.origin;
const browser = await chromium.launch({
  executablePath: find("chrome")!,
  headless: true,
});
const problems = new Set<string>();
const outside = new Set<string>();
if (SHOTS) await mkdir(SHOTS, { recursive: true });

async function open(
  path: string,
  look: "dark" | "light" = "dark",
  width = 1280,
): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    colorScheme: look,
  });
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && path !== "/nothing")
      problems.add(`${path}: the console says “${message.text()}”`);
  });
  page.on("pageerror", (error) =>
    problems.add(`${path}: the page failed with “${error.message}”`),
  );
  page.on("response", (response) => {
    if (response.status() >= 400 && path !== "/nothing")
      problems.add(`${path}: ${response.url()} answers ${response.status()}`);
  });
  await page.goto(base + path, { waitUntil: "load" });
  return page;
}

const ids = new Map<string, Set<string>>();
const wanted: { from: string; to: URL }[] = [];
const waiting = ["/"];
const seen = new Set(waiting);
const add = (path: string) => {
  if (!seen.has(path)) {
    seen.add(path);
    waiting.push(path);
  }
};

const sitemaps: string[] = [];
const robots = await (await fetch(`${base}/robots.txt`)).text();
for (const [, address] of robots.matchAll(/Sitemap: (\S+)/g))
  sitemaps.push(address!);
const pages: string[] = [];
while (sitemaps.length > 0) {
  const address = sitemaps.pop()!;
  if (!address.startsWith(ADDRESS))
    problems.add(`${address} is not at ${ADDRESS}`);
  const response = await fetch(address.replace(ADDRESS, base));
  if (!response.ok) problems.add(`${address} is missing`);
  for (const [, place] of (await response.text()).matchAll(
    /<loc>(.*?)<\/loc>/g,
  ))
    (place!.endsWith(".xml") ? sitemaps : pages).push(place!);
}
if (pages.length < 10) problems.add("The sitemap has too few pages");
for (const page of pages) {
  if (!page.startsWith(ADDRESS)) problems.add(`${page} is not at ${ADDRESS}`);
  add(new URL(page).pathname.replace(/(.)\/$/, "$1"));
}

while (waiting.length > 0) {
  await Promise.all(
    waiting.splice(0, 4).map(async (path) => {
      const page = await open(path);
      const details = await page.evaluate(() => {
        const meta = (name: string) =>
          document
            .querySelector(`meta[name="${name}"], meta[property="${name}"]`)
            ?.getAttribute("content") ?? "";
        return {
          title: document.title,
          description: meta("description"),
          picture: meta("og:image"),
          canonical:
            document
              .querySelector("link[rel=canonical]")
              ?.getAttribute("href") ?? "",
          ids: [...document.querySelectorAll("[id]")].map(({ id }) => id),
          links: [
            ...document.querySelectorAll<HTMLElement>(
              "a[href], img[src], video[src], source[src], link[href]",
            ),
          ].flatMap((element) =>
            [element.getAttribute("href"), element.getAttribute("src")].filter(
              (link) => link !== null,
            ),
          ),
          headings: document.querySelectorAll("h1").length,
        };
      });
      ids.set(path, new Set(details.ids));
      for (const key of [
        "title",
        "description",
        "picture",
        "canonical",
      ] as const)
        if (!details[key]) problems.add(`${path} has no ${key}`);
      if (details.headings !== 1)
        problems.add(`${path} has ${details.headings} main headings`);
      for (const address of [details.picture, details.canonical])
        if (address && !address.startsWith(ADDRESS))
          problems.add(`${path}: ${address} is not at ${ADDRESS}`);
      if (details.picture) {
        const picture = await fetch(details.picture.replace(ADDRESS, base));
        const size = picture.ok
          ? await sharp(await picture.arrayBuffer()).metadata()
          : null;
        if (size?.width !== 1200 || size.height !== 630)
          problems.add(`${path}: its share picture is not 1200 by 630`);
      }
      for (const link of details.links) {
        if (/^(data|mailto|blob):/.test(link)) continue;
        const to = new URL(link.replace(ADDRESS, base), base + path);
        if (to.origin !== base) outside.add(to.href);
        else {
          wanted.push({ from: path, to });
          if (
            !/\.\w+$/.test(to.pathname) &&
            (await fetch(to)).headers.get("content-type")?.includes("html")
          )
            add(to.pathname.replace(/(.)\/$/, "$1"));
        }
      }
      await page.close();

      for (const [look, width] of [
        ["dark", 1280],
        ["light", 1280],
        ["dark", 390],
      ] as const) {
        const view = await open(path, look, width);
        await view.waitForTimeout(400);
        const wide = await view.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        if (wide > 0)
          problems.add(`${path} is ${wide}px too wide at ${width}px`);
        await view.evaluate(AXE);
        const found = await view.evaluate<
          { id: string; impact: string; nodes: { target: string[] }[] }[]
        >(`axe.run().then(({ violations }) => violations)`);
        for (const { id, impact, nodes } of found)
          if (impact === "serious" || impact === "critical")
            problems.add(
              `${path}, ${look}, ${width}px: ${id} at ${nodes[0]!.target.join(" ")}`,
            );
        if (SHOTS)
          await view.screenshot({
            path: join(
              SHOTS,
              `${path.replaceAll("/", "_")}-${look}-${width}.png`,
            ),
            fullPage: path === "/",
          });
        await view.close();
      }
    }),
  );
}

for (const { from, to } of wanted) {
  const response = await fetch(to);
  if (!response.ok)
    problems.add(`${from} links to ${to.pathname}, which is missing`);
  const anchor = decodeURIComponent(to.hash.slice(1));
  const there = ids.get(to.pathname.replace(/(.)\/$/, "$1"));
  if (anchor && there && !there.has(anchor))
    problems.add(
      `${from} links to ${to.pathname}${to.hash}, which has no such part`,
    );
}

const lost = await open("/nothing");
if ((await fetch(`${base}/nothing`)).status !== 404)
  problems.add("A page that does not exist is not answered with 404");
await lost.getByRole("heading", { name: "There is no page here." }).waitFor();
await lost.close();

// Search in the docs finds a page by a word in it.
const docs = await open("/docs");
await docs.keyboard.press("Meta+k");
await docs
  .getByRole("dialog")
  .getByRole("combobox")
  .or(docs.getByRole("dialog").getByRole("searchbox"))
  .or(docs.getByRole("dialog").getByRole("textbox"))
  .first()
  .fill("worktree");
await docs
  .getByRole("dialog")
  .getByText("Worktrees")
  .first()
  .waitFor({ timeout: 10_000 })
  .catch(() => problems.add("Search in the docs does not find “worktree”"));
await docs.close();

await browser.close();
await server.stop(true);
console.log(
  `Checked ${seen.size} pages and ${new Set(wanted.map(({ to }) => to.href)).size} links.\nLinks to other sites, not opened:\n${[
    ...outside,
  ]
    .sort()
    .map((link) => `  ${link}`)
    .join("\n")}`,
);
if (problems.size > 0) {
  console.error(
    `\n${problems.size} problems\n${[...problems].map((each) => `  ✗ ${each}`).join("\n")}`,
  );
  process.exit(1);
}
console.log("✓ No problems.");
