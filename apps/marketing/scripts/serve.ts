/** Serves the built site on this computer only, the way a static host does. */
import { existsSync, statSync } from "node:fs";
import { join, normalize } from "node:path";

const DIST = join(import.meta.dir, "../dist");

export function serve(port: number) {
  const fileAt = (path: string) => {
    const file = normalize(join(DIST, path));
    return file.startsWith(DIST) && existsSync(file) && statSync(file).isFile()
      ? file
      : null;
  };
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const found =
        fileAt(path) ??
        fileAt(`${path.replace(/\/$/, "")}/index.html`) ??
        fileAt(`${path.replace(/\/$/, "")}.html`);
      return found
        ? new Response(Bun.file(found))
        : new Response(Bun.file(join(DIST, "404.html")), { status: 404 });
    },
  });
}

if (import.meta.main) {
  if (!existsSync(join(DIST, "index.html"))) {
    console.error("Build the site first, with “bun run site”.");
    process.exit(1);
  }
  const { url } = serve(Number(process.env.PORT ?? 4400));
  console.log(`The site is at ${url.href}, and the docs at ${url.href}docs`);
}
