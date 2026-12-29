/** How should live pictures reach the web app? Time from the browser painting a frame to the app having decoded it. */
import { chromium } from "playwright-core";

const source = `<!doctype html><body style="margin:0"><canvas id=c width=1280 height=800></canvas><script>const g=c.getContext('2d');(function run(){const v=Date.now()%65536;g.fillStyle='#fff';g.fillRect(0,0,1280,800);g.fillStyle='#246';g.font='16px system-ui';for(let y=0;y<40;y++)g.fillText('Row '+y+' the quick brown fox jumps over 12,345.67 '.repeat(3),10,80+y*18);g.fillStyle='#000';for(let b=0;b<16;b++)if(v>>b&1)g.fillRect(b*40,0,40,40);requestAnimationFrame(run)})()</script>`;
const viewer = `<!doctype html><body><img id=img><script>window.lags=[];window.stamps=[];
const probe=(im,w,h)=>{const o=new OffscreenCanvas(w,h),g=o.getContext('2d');g.drawImage(im,0,0);let v=0;const k=w/1280;for(let b=0;b<16;b++)if(g.getImageData((b*40+20)*k,20*k,1,1).data[0]<128)v|=1<<b;lags.push((Date.now()%65536-v+65536)%65536);stamps.push(performance.now())};
window.start=(kind)=>{lags.length=0;stamps.length=0;window.stop?.();
 if(kind==='binary WebSocket'){const s=new WebSocket(location.origin.replace('http','ws')+'/ws');s.binaryType='arraybuffer';s.onmessage=async e=>{const b=await createImageBitmap(new Blob([e.data],{type:'image/jpeg'}));probe(b,b.width,b.height);b.close();s.send('ok')};window.stop=()=>s.close()}
 if(kind==='server-sent events, base64'){const s=new EventSource('/sse');s.onmessage=async e=>{const b=await createImageBitmap(await(await fetch('data:image/jpeg;base64,'+e.data)).blob());probe(b,b.width,b.height);b.close();fetch('/ack',{method:'POST'})};window.stop=()=>s.close()}
};</script>`;

type Send = (frame: Buffer) => void;
let send: Send | null = null;
let ready = true;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  routes: {
    "/": new Response(viewer, { headers: { "content-type": "text/html" } }),
    "/ack": () => {
      ready = true;
      return new Response();
    },
    "/sse": () =>
      new Response(
        new ReadableStream({
          start(c) {
            ready = true;
            send = (f) => {
              try {
                c.enqueue(`data: ${f.toString("base64")}\n\n`);
              } catch {}
            };
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
    "/ws": (request, server) =>
      server.upgrade(request) ? undefined : new Response("no", { status: 400 }),
  },
  websocket: {
    open(ws) {
      ready = true;
      send = (f) => void ws.send(f);
    },
    message() {
      ready = true;
    },
  },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const app = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const view = await browser.newPage();
await app.setContent(source);
await view.goto(server.url.href);
const cdp = await app.context().newCDPSession(app);
cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
  void cdp.send("Page.screencastFrameAck", { sessionId });
  // A viewer that is still busy skips this frame instead of falling behind.
  if (!ready || !send) return;
  ready = false;
  send(Buffer.from(data, "base64"));
});
await cdp.send("Page.startScreencast", {
  format: "jpeg",
  quality: 70,
  everyNthFrame: 1,
});
for (const kind of ["binary WebSocket", "server-sent events, base64"]) {
  await view.evaluate(
    (k) => (window as never as { start(k: string): void }).start(k),
    kind,
  );
  await Bun.sleep(4000);
  const { lags, seconds } = await view.evaluate(() => {
    const w = window as never as { lags: number[]; stamps: number[] };
    return {
      lags: [...w.lags],
      seconds: (w.stamps.at(-1)! - w.stamps[0]!) / 1000,
    };
  });
  const sorted = lags.toSorted((a, b) => a - b);
  console.log(
    `${kind.padEnd(30)} ${(lags.length / seconds).toFixed(0)} fps  p50 ${sorted[Math.floor(sorted.length / 2)]} ms  p95 ${sorted[Math.floor(sorted.length * 0.95)]} ms`,
  );
}
await browser.close();
await server.stop(true);
