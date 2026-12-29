import { setTimeout as sleep } from "node:timers/promises";

import type { Log } from "./log";
import { find } from "./os/resolver";

const run = async (...args: string[]) => {
  const program = find("portless");
  if (!program) return null;
  const child = Bun.spawn([process.execPath, program, ...args], {
    stdout: "pipe",
    stderr: "ignore",
    stdin: "ignore",
  });
  const timer = setTimeout(() => child.kill(), 4000);
  const [out, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  clearTimeout(timer);
  return code === 0 ? out.trim() : null;
};

/** The proxy can start after us, for example at login. It is looked for less and less, for about four minutes. */
export async function findShortAddress(
  host: string,
  port: number,
  log: Log,
  signal: AbortSignal,
) {
  for (const seconds of [0, 5, 15, 30, 60, 120]) {
    if (process.env.CHAT_STUDIO_PORTLESS === "off" || !find("portless"))
      return null;
    if (seconds) await sleep(seconds * 1000, null, { signal, ref: false });
    const found = await shortAddress(host, port, log);
    if (found) return found;
  }
  return null;
}

/**
 * Adds a name without a port, when the person already runs a portless proxy. Never starts one.
 * Returns the address and a way to take the name back.
 */
async function shortAddress(
  host: string,
  port: number,
  log: Log,
): Promise<{ url: string; host: string; remove(): Promise<void> } | null> {
  const name = host.replace(/\.localhost$/, "");
  // Without --force: that flag would stop another app that has this name.
  if ((await run("alias", name, String(port), "--tld", "localhost")) === null)
    return null;
  const remove = async () =>
    void (await run("alias", "--remove", name, "--tld", "localhost"));
  const url = (await run("get", name))?.split("\n").at(-1) ?? "";
  try {
    // A proxy that is not running, or does not know the name yet, must not become the address people see.
    if (!/^https?:\/\//.test(url)) throw new Error("no address");
    const health = await fetch(new URL("/api/health", url), {
      signal: AbortSignal.timeout(2500),
      tls: { rejectUnauthorized: false },
    });
    if (!health.ok && health.status !== 403)
      throw new Error(`answered ${health.status}`);
    return { url: url.replace(/\/$/, ""), host: new URL(url).host, remove };
  } catch (error) {
    log.info("No short address: the portless proxy does not answer", {
      error: String(error),
    });
    await remove();
    return null;
  }
}
