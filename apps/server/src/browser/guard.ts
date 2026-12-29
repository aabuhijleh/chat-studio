import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";

/** Where data goes: this computer, a place the team shares, or the real thing. “nowhere” is a name that leads nowhere yet. */
export type Reach = "local" | "shared" | "production" | "nowhere";

/** Host names that a team gives to the places it shares. */
export const SHARED =
  /(^|[.-])(staging|stage|stg|uat|test|testing|qa|dev|develop|development|sandbox|preview|demo|int|integration)\d*([.-]|$)/i;
const LOOPBACK = /^((::ffff:)?127(\.\d{1,3}){3}|::1|0\.0\.0\.0)$/;
/** Counting visits is not a write anyone needs to hear about. It is still stopped. */
const COUNTERS =
  /(google-analytics|googletagmanager|doubleclick|segment\.(io|com)|mixpanel|amplitude|fullstory|hotjar|posthog|datadoghq|browser-intake|sentry\.io|intercom|launchdarkly|statsig|heapanalytics)/i;

/** An app can also be open at this computer's address in the network. */
function isMine(address: string) {
  // “fe80::1%15” also names the network it is on.
  const plain = address.split("%")[0]!;
  return (
    LOOPBACK.test(plain) ||
    Object.values(networkInterfaces()).some((each) =>
      each?.some((one) => one.address === plain),
    )
  );
}

const known = new Map<string, Promise<Reach>>();

/** Decides by where the name really leads, so a local app on a company domain counts as local. */
export function reachOf(host: string): Promise<Reach> {
  const name = host.replace(/^\[|\]$/g, "").toLowerCase();
  let reach = known.get(name);
  if (!reach) {
    reach = (async (): Promise<Reach> => {
      if (
        name === "localhost" ||
        name.endsWith(".localhost") ||
        LOOPBACK.test(name)
      )
        return "local";
      try {
        const addresses = await lookup(name, { all: true });
        if (addresses.every(({ address }) => isMine(address))) return "local";
      } catch {
        // Some local stacks add their name only when they start. Do not remember this answer.
        known.delete(name);
        return "nowhere";
      }
      return SHARED.test(name) ? "shared" : "production";
    })();
    known.set(name, reach);
    // Names move when a VPN or a local stack starts.
    setTimeout(() => known.delete(name), 60_000).unref();
  }
  return reach;
}

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface Blocked {
  host: string;
  reach: Reach;
  what: string;
}

/** Whether the agent may make this request. `allowed` holds the shared hosts you agreed to in this chat. */
export async function judge(
  method: string,
  url: string,
  allowed: ReadonlySet<string>,
): Promise<Blocked | null> {
  if (READS.has(method.toUpperCase()) || !/^https?:/.test(url)) return null;
  const { host, hostname, pathname } = new URL(url);
  const reach = await reachOf(hostname);
  // “nowhere” is stopped too. This computer could not find the name, but the browser might.
  if (reach === "local" || (reach === "shared" && allowed.has(hostname)))
    return null;
  return { host: hostname, reach, what: `${method} ${host}${pathname}` };
}

export const isCounter = (host: string) => COUNTERS.test(host);
