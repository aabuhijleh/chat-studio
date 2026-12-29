/** Which guard stops every way a page can send data to another computer? Two host names lead to one server here, which notes what arrives. */
import { type CDPSession, chromium } from "playwright-core";

const WAYS = ["page", "frame", "beacon", "worker", "new window"] as const;
const arrived = new Set<string>();
const html = (body: string) =>
  new Response(`<!doctype html>${body}`, {
    headers: { "content-type": "text/html" },
  });
const send = (to: string) =>
  `fetch('${to}', { method: 'POST', body: 'x', mode: 'no-cors' })`;

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname, port } = new URL(request.url);
    const other = `http://other.test:${port}`;
    if (request.method === "POST")
      arrived.add(decodeURIComponent(pathname.slice(1)));
    if (pathname === "/frame.html")
      return html(`<script>${send(`${other}/frame`)}</script>`);
    if (pathname !== "/") return html("ok");
    return html(`<iframe src="http://third.test:${port}/frame.html"></iframe>
      <form method=post target=_blank action="${other}/new window"><input name=a value=1></form>
      <script>
        ${send(`${other}/page`)};
        navigator.sendBeacon('${other}/beacon', 'x');
        new Worker(URL.createObjectURL(new Blob([${JSON.stringify(send(`${other}/worker`))}])));
        document.forms[0].submit();
      </script>`);
  },
});

const chrome = await chromium.launch({
  channel: "chrome",
  args: ["--host-resolver-rules=MAP *.test 127.0.0.1"],
});

async function stopWrites(session: CDPSession) {
  session.on("Fetch.requestPaused", ({ requestId, request }) => {
    const write = request.method === "POST";
    session
      .send(
        write ? "Fetch.failRequest" : "Fetch.continueRequest",
        write ? { requestId, errorReason: "BlockedByClient" } : { requestId },
      )
      .catch(() => {});
  });
  await session.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
}

const GUARDS = ["none", "each window", "whole browser", "context.route"];
const table: Record<string, Record<string, string>> = {};
for (const guard of GUARDS) {
  arrived.clear();
  const context = await chrome.newContext();
  const whole =
    guard === "whole browser" ? await chrome.newBrowserCDPSession() : null;
  if (whole) await stopWrites(whole);
  if (guard === "context.route")
    await context.route("**", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
  if (guard === "each window")
    context.on("page", (page) => {
      context
        .newCDPSession(page)
        .then(stopWrites)
        .catch(() => {});
    });
  const page = await context.newPage();
  // The first window has its guard before it goes anywhere.
  await Bun.sleep(200);
  await page.goto(server.url.href);
  await Bun.sleep(1500);
  table[guard] = Object.fromEntries(
    WAYS.map((way) => [way, arrived.has(way) ? "arrives" : "stopped"]),
  );
  await whole?.detach();
  await context.close();
}
console.table(table);
await chrome.close();
await server.stop(true);
