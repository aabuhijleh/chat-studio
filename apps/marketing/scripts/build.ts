/** Builds the whole site into apps/marketing/dist: these pages, with the docs under /docs. */
import { cp, rename, rm } from "node:fs/promises";
import { join } from "node:path";

import { ADDRESS } from "../../../site.config";

const APPS = join(import.meta.dir, "../..");
const run = async (app: string, ...command: string[]) => {
  const child = Bun.spawn([process.execPath, ...command], {
    cwd: join(APPS, app),
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, problem] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if ((await child.exited) !== 0) {
    console.error(out + problem);
    throw new Error(`The build of ${app} failed`);
  }
};

await run("docs", "scripts/generate.ts");
await Promise.all([
  run("docs", "x", "--bun", "blume", "build"),
  run("marketing", "x", "--bun", "astro", "build"),
]);
const target = join(APPS, "marketing/dist/docs");
await rm(target, { recursive: true, force: true });
await cp(join(APPS, "docs/dist"), target, { recursive: true });
// Cloudflare reads this file only at the top. Its paths already start with /docs.
await rename(join(target, "_headers"), join(target, "../_headers"));
console.log(`Built apps/marketing/dist for ${ADDRESS}`);
