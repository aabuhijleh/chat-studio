/** A named address through portless, or a plain *.localhost name with a port? Checks HTTP, WebSocket and speed. */
import { chromium } from "playwright-core";

const NAME = "chat-studio-probe";
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  routes: {
    "/": () =>
      new Response("<title>ok</title>", {
        headers: { "content-type": "text/html" },
      }),
    "/ws": (r, s) =>
      s.upgrade(r) ? undefined : new Response("no", { status: 400 }),
  },
  websocket: {
    message(ws, m) {
      ws.send(m);
    },
  },
});
const ways: [string, string][] = [
  ["name and port, no proxy", `http://${NAME}.localhost:${server.port}`],
];
const alias = await Bun.$`portless alias ${NAME} ${server.port}`
  .nothrow()
  .quiet();
const url =
  alias.exitCode === 0
    ? (await Bun.$`portless get ${NAME}`.nothrow().text()).trim()
    : "";
if (url) ways.push(["portless", url]);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [name, address] of ways) {
    const tab = await browser.newPage();
    const loaded = await tab.goto(address).then(
      () => "page loads",
      (error: Error) => `page fails: ${error.message.split("\n")[0]}`,
    );
    const lag =
      loaded === "page loads"
        ? await tab
            .evaluate(async () => {
              const socket = new WebSocket(
                `${location.origin.replace("http", "ws")}/ws`,
              );
              await new Promise((ok, no) => {
                socket.onopen = ok;
                socket.onerror = no;
              });
              const frame = new Uint8Array(200_000);
              const times: number[] = [];
              for (let i = 0; i < 100; i++) {
                const t = performance.now();
                socket.send(frame);
                await new Promise((ok) => {
                  socket.onmessage = ok;
                });
                times.push(performance.now() - t);
              }
              return `200 KB round trip ${times.toSorted((a, b) => a - b)[50]!.toFixed(1)} ms, secure context ${isSecureContext}`;
            })
            .catch((e: Error) => `WebSocket fails: ${e.message.slice(0, 80)}`)
        : "";
    console.log(`${name.padEnd(26)} ${address}  ${loaded}  ${lag}`);
  }
} finally {
  await browser.close();
  await server.stop(true);
  if (url) await Bun.$`portless alias --remove ${NAME}`.quiet();
}
console.log(
  "routes left:",
  (await Bun.$`portless list`.text()).trim().split("\n")[0],
);
