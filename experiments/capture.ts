/**
 * Which way of capturing a browser window gives sharp, evenly timed frames?
 * The page draws a frame counter as a bar code, so every captured picture says which frame it holds.
 */
import { type Browser, chromium, type Page } from "playwright-core";

const SECONDS = 3;
const page = `<!doctype html><body style="margin:0;background:#fff;font:16px sans-serif">
<canvas id=c width=1280 height=40 style="position:absolute;left:0;top:0"></canvas>
<div id=box style="position:absolute;top:100px;width:80px;height:80px;background:#346bf1"></div>
<div style="position:absolute;top:220px;columns:3;width:1200px">${"The quick brown fox jumps over the lazy dog. ".repeat(120)}</div>
<script>
const g=c.getContext('2d');let n=0;window.drawn=[];
(function run(){n++;g.fillStyle='#fff';g.fillRect(0,0,1280,40);g.fillStyle='#000';
for(let b=0;b<16;b++) if(n>>b&1) g.fillRect(b*40,0,40,40);
box.style.left=(n*4%1200)+'px';drawn.push([n,Date.now()]);requestAnimationFrame(run)})();
</script>`;

interface Shot {
  at: number;
  data: string;
}
const flags = [
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
];

/** Reads the bar code back in a page, because the browser already has a JPEG decoder. */
async function read(reader: Page, shots: Shot[], type: string) {
  const found: { n: number; w: number; h: number }[] = [];
  for (let from = 0; from < shots.length; from += 10)
    found.push(...(await readSome(reader, shots.slice(from, from + 10), type)));
  return found;
}

const readSome = (reader: Page, shots: Shot[], type: string) =>
  reader.evaluate(
    async ({ list, type }) => {
      const out: { n: number; w: number; h: number }[] = [];
      for (const data of list) {
        const image = await createImageBitmap(
          await (await fetch(`data:image/${type};base64,${data}`)).blob(),
        );
        const canvas = new OffscreenCanvas(image.width, image.height);
        const g = canvas.getContext("2d")!;
        g.drawImage(image, 0, 0);
        const k = image.width / 1280;
        let n = 0;
        for (let b = 0; b < 16; b++)
          if (g.getImageData((b * 40 + 20) * k, 20 * k, 1, 1).data[0]! < 128)
            n |= 1 << b;
        out.push({ n, w: image.width, h: image.height });
      }
      return out;
    },
    { list: shots.map((s) => s.data), type },
  );

async function screencast(
  tab: Page,
  format: "jpeg" | "png",
  quality: number,
  scale: number,
) {
  const cdp = await tab.context().newCDPSession(tab);
  const shots: Shot[] = [];
  cdp.on("Page.screencastFrame", (frame) => {
    shots.push({ at: frame.metadata.timestamp! * 1000, data: frame.data });
    void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId });
  });
  await cdp.send("Page.startScreencast", {
    format,
    quality,
    everyNthFrame: 1,
    maxWidth: 1280 * scale,
    maxHeight: 800 * scale,
  });
  await Bun.sleep(SECONDS * 1000);
  await cdp.send("Page.stopScreencast");
  return shots;
}

async function polling(tab: Page, quality: number) {
  const cdp = await tab.context().newCDPSession(tab);
  const shots: Shot[] = [];
  const end = Date.now() + SECONDS * 1000;
  while (Date.now() < end) {
    const at = Date.now();
    const { data } = await cdp.send("Page.captureScreenshot", {
      format: "jpeg",
      quality,
      optimizeForSpeed: true,
    });
    shots.push({ at, data });
  }
  return shots;
}

const median = (list: number[]) =>
  list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

async function trial(
  browser: Browser,
  name: string,
  scale: number | null,
  take: (tab: Page) => Promise<Shot[]>,
  type = "jpeg",
) {
  const context = await browser.newContext(
    scale === null
      ? { viewport: null }
      : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: scale },
  );
  const tab = await context.newPage();
  await tab.setContent(page);
  await Bun.sleep(500);
  const shots = await take(tab);
  const drawn = new Map(
    await tab.evaluate(
      () => (window as unknown as { drawn: [number, number][] }).drawn,
    ),
  );
  const reader = await (await browser.newContext()).newPage();
  const seen = await read(reader, shots, type);
  const gaps = seen.slice(1).map((s, i) => s.n - seen[i]!.n);
  const lag = seen
    .map((s, i) => shots[i]!.at - (drawn.get(s.n) ?? NaN))
    .filter(Number.isFinite);
  const spread = lag.toSorted((a, b) => a - b);
  console.log(
    [
      name.padEnd(34),
      `${(shots.length / SECONDS).toFixed(1)} fps`,
      `${seen[0]?.w}x${seen[0]?.h}`,
      `skipped ${gaps.filter((g) => g > 1).reduce((a, g) => a + g - 1, 0)}`,
      `worst gap ${Math.max(...gaps)}`,
      `stamp-draw ${median(lag).toFixed(0)}ms (p5 ${spread[Math.floor(spread.length * 0.05)]?.toFixed(0)}, p95 ${spread[Math.floor(spread.length * 0.95)]?.toFixed(0)})`,
      `${Math.round(median(shots.map((s) => s.data.length * 0.75)) / 1024)} KB/frame`,
    ].join("  "),
  );
  await context.close();
  await reader.context().close();
}

/** Emulated scale: the browser still paints its surface at 1x. */
const emulated = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: flags,
});
console.log(`Chrome ${emulated.version()}, emulated scale`);
for (const scale of [1, 2]) {
  await trial(emulated, `screencast jpeg 90 @${scale}x`, scale, (tab) =>
    screencast(tab, "jpeg", 90, scale),
  );
  await trial(emulated, `screenshot loop jpeg 90 @${scale}x`, scale, (tab) =>
    polling(tab, 90),
  );
}
await emulated.close();

/** Real scale: the whole browser runs at 2x, as on a Retina screen. */
const real = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [...flags, "--force-device-scale-factor=2", "--window-size=1280,800"],
});
console.log("\nReal 2x scale");
for (const quality of [80, 90, 100])
  await trial(real, `screencast jpeg ${quality}`, null, (tab) =>
    screencast(tab, "jpeg", quality, 2),
  );
await trial(
  real,
  "screencast png",
  null,
  (tab) => screencast(tab, "png", 100, 2),
  "png",
);
await trial(real, "3 windows at once, jpeg 90", null, async (tab) => {
  const others = await Promise.all(
    [1, 2].map(async () => {
      const other = await tab.context().newPage();
      await other.setContent(page);
      return other;
    }),
  );
  const [first] = await Promise.all(
    [tab, ...others].map((each) => screencast(each, "jpeg", 90, 2)),
  );
  return first!;
});
await real.close();
