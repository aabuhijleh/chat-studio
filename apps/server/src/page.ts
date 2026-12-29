import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import { APP_ROOT, BUILT_PAGE } from "./os/resolver";

const WEB = join(APP_ROOT, "apps/web");

/** Changes whenever a file that the page is built from changes. */
async function fingerprint(): Promise<string> {
  const hash = createHash("sha256");
  for (const folder of [
    join(WEB, "src"),
    join(APP_ROOT, "packages/contracts/src"),
    join(APP_ROOT, "packages/film/src"),
    join(APP_ROOT, "assets"),
  ]) {
    const files = (await readdir(folder, { recursive: true })).sort();
    const stats = await Promise.all(
      files.map((file) => stat(join(folder, file))),
    );
    files.forEach((file, i) =>
      hash.update(`${file} ${stats[i]!.size} ${stats[i]!.mtimeMs}\n`),
    );
  }
  for (const file of [join(WEB, "index.html"), join(APP_ROOT, "bun.lock")])
    hash.update(`${(await stat(file)).mtimeMs}`);
  return hash.digest("hex").slice(0, 20);
}

/** The finished web app as files. Built when its source changed, and used again after that. */
export async function buildPage(cache: string): Promise<string> {
  if (BUILT_PAGE) return BUILT_PAGE;
  const target = join(cache, await fingerprint());
  if (existsSync(join(target, "index.html"))) return target;
  const unfinished = `${target}.${process.pid}`;
  await bundlePage(unfinished);
  await mkdir(cache, { recursive: true });
  // Several instances may build at once. The first one wins, and they are all the same.
  await rename(unfinished, target).catch(() =>
    rm(unfinished, { recursive: true, force: true }),
  );
  for (const name of await readdir(cache)) {
    const old = join(cache, name);
    if (
      old !== target &&
      Date.now() - (await stat(old)).mtimeMs > 14 * 86_400_000
    )
      await rm(old, { recursive: true, force: true });
  }
  return target;
}

/** Builds the web app from its source into a folder. Returns the files it came from. */
export async function bundlePage(folder: string): Promise<string[]> {
  const { default: tailwind } = (await import(
    Bun.resolveSync("bun-plugin-tailwind", WEB)
  )) as { default: Bun.BunPlugin };
  const result = await Bun.build({
    entrypoints: [join(WEB, "index.html")],
    outdir: folder,
    plugins: [tailwind],
    minify: true,
    splitting: true,
    sourcemap: "none",
    publicPath: "/",
    metafile: true,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success)
    throw new Error(
      `The page could not be built. ${result.logs.map(String).join("\n")}`,
    );
  return Object.keys(result.metafile!.inputs);
}

/** The page may load its own files and nothing else. */
const POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss: data: blob:",
  "frame-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

/** Serves the built page. Any path without a file is a place inside the app. */
export function pageServer(
  folder: string,
): (request: Request) => Promise<Response> {
  return async (request) => {
    // Every file of the page has a plain name, so nothing needs decoding.
    const path = new URL(request.url).pathname;
    const name = /^\/[\w.-]+\.\w+$/.test(path) ? path.slice(1) : "index.html";
    const file = Bun.file(join(folder, name));
    if (name !== "index.html" && !(await file.exists()))
      return new Response("Not found", { status: 404 });
    return new Response(file, {
      headers: {
        "content-type": file.type,
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        // Names of built files change with their content.
        "cache-control":
          name === "index.html"
            ? "no-cache"
            : "public, max-age=31536000, immutable",
        ...(name === "index.html" && { "content-security-policy": POLICY }),
      },
    });
  };
}
