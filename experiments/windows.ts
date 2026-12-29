/** How do window sizes, popups and element references behave when the whole browser runs at 2x? */
import { chromium, type Page } from "playwright-core";
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  routes: {
    "/": () =>
      new Response(
        `<title>Main</title><button id=b onclick="window.open('/popup','x','width=700,height=500')">Open documents</button><input aria-label="Company"><script>setInterval(()=>document.body.style.background='#fff'+(Date.now()%16).toString(16),50)</script>`,
        { headers: { "content-type": "text/html" } },
      ),
    "/popup": () =>
      new Response(
        "<title>Documents</title><h1>Filing</h1><script>setInterval(()=>document.body.style.background='#fff'+(Date.now()%16).toString(16),50)</script>",
        { headers: { "content-type": "text/html" } },
      ),
  },
});
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--force-device-scale-factor=2"],
});
const frameSize = async (tab: Page) => {
  const cdp = await tab.context().newCDPSession(tab);
  const got = new Promise<string>((done) =>
    cdp.once("Page.screencastFrame", ({ data, metadata }) => {
      const b = Buffer.from(data, "base64");
      let i = 2;
      while (!(b[i] === 0xff && b[i + 1]! >= 0xc0 && b[i + 1]! <= 0xc2))
        i += 2 + b.readUInt16BE(i + 2);
      done(
        `${b.readUInt16BE(i + 7)}x${b.readUInt16BE(i + 5)} (device ${metadata.deviceWidth}x${metadata.deviceHeight})`,
      );
    }),
  );
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 80 });
  return Promise.race([got, Bun.sleep(3000).then(() => "no frame")]);
};
for (const [name, options] of [
  ["viewport null", { viewport: null }],
  [
    "viewport 1280x800, scale 2",
    { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
  ],
] as const) {
  const context = await browser.newContext(options);
  const tab = await context.newPage();
  await tab.goto(server.url.href);
  const cdp = await context.newCDPSession(tab);
  await cdp.send("Page.enable");
  cdp.on("Page.windowOpen", (event) =>
    console.log("  windowOpen features", event.windowFeatures),
  );
  console.log(
    name,
    await frameSize(tab),
    await tab.evaluate(() =>
      [innerWidth, innerHeight, devicePixelRatio].join(),
    ),
  );
  const snapshot = await tab.ariaSnapshot({ mode: "ai" });
  const ref = /button "Open documents" \[ref=(\w+)\]/.exec(snapshot)?.[1];
  const locator = await (
    tab as Page & { getByRef(r: string): ReturnType<Page["locator"]> }
  )
    .getByRef(ref!)
    .normalize();
  console.log("  ref", ref, "->", String(locator));
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    locator.click(),
  ]);
  await popup.waitForLoadState();
  console.log(
    "  popup",
    await popup.evaluate(() =>
      [innerWidth, innerHeight, devicePixelRatio].join(),
    ),
    await frameSize(popup),
    "opener",
    (await popup.opener()) === tab,
  );
  await popup.setViewportSize({ width: 700, height: 500 });
  console.log(
    "  popup resized",
    await popup.evaluate(() =>
      [innerWidth, innerHeight, devicePixelRatio].join(),
    ),
    await frameSize(popup),
  );
  await context.close();
}
await browser.close();
await server.stop(true);
