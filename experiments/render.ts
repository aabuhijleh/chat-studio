/**
 * How fast can a finished video be drawn? One composition, 1920x1080: a backdrop, two 2x window pictures, a
 * cursor and a caption. Each way draws the same 120 frames.
 */
import { type Browser, chromium, type Page } from "playwright-core";

const FRAMES = 120;
const out = `${process.env.TMPDIR ?? "/tmp"}/chat-studio-render-${process.pid}`;
await Bun.$`mkdir -p ${out}`;

const html = `<!doctype html><body style="margin:0;overflow:hidden;background:#0a0f1c">
<div id=dom style="position:relative;width:1920px;height:1080px;background:linear-gradient(150deg,#16233f,#0a0f1c 60%);font:600 44px system-ui;color:#fff"></div>
<script>
const shots=[];
async function setup(){ // two 2560x1600 pages of text, as JPEGs, like real footage
  for(let k=0;k<2;k++){const c=new OffscreenCanvas(2560,1600),g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,2560,1600);g.fillStyle='#223';g.font='28px system-ui';
  for(let y=0;y<50;y++)g.fillText(('Row '+y+' the quick brown fox jumps over 12,345.67 ').repeat(4),20,40+y*31);
  const b=await c.convertToBlob({type:'image/jpeg',quality:.9});shots.push({blob:b,url:URL.createObjectURL(b)})}
  dom.innerHTML=shots.map((s,i)=>'<img id=w'+i+' src="'+s.url+'" style="position:absolute;width:1280px;height:800px;transform-origin:0 0;border-radius:12px;box-shadow:0 30px 80px -20px #000">').join('')+'<div id=cur style="position:absolute;width:40px;height:40px;border-radius:50%;background:#ff5c38"></div><div style="position:absolute;bottom:50px;width:100%;text-align:center">Search for a company</div>';
  await Promise.all([...document.images].map(i=>i.decode()));}
window.seek=f=>{const p=f/${FRAMES};w0.style.transform='translate('+(60+p*80)+'px,120px) scale('+(1-p*.3)+')';w1.style.transform='translate('+(1000-p*80)+'px,200px) scale('+(.6+p*.2)+')';cur.style.transform='translate('+(200+p*1200)+'px,'+(300+p*300)+'px)'};
window.encode=async()=>{const c=new OffscreenCanvas(1920,1080),g=c.getContext('2d',{alpha:false});const chunks=[];
 const enc=new VideoEncoder({output:(k)=>{const b=new Uint8Array(k.byteLength);k.copyTo(b);chunks.push(b)},error:e=>{throw e}});
 enc.configure({codec:'avc1.640033',width:1920,height:1080,bitrate:12e6,framerate:60,avc:{format:'annexb'},latencyMode:'quality'});
 const grad=g.createLinearGradient(0,0,1920,1080);grad.addColorStop(0,'#16233f');grad.addColorStop(.6,'#0a0f1c');
 const t=performance.now();
 for(let f=0;f<${FRAMES};f++){const p=f/${FRAMES};
  const [a,b]=await Promise.all(shots.map(s=>createImageBitmap(s.blob))); // real footage changes picture most frames
  g.fillStyle=grad;g.fillRect(0,0,1920,1080);g.imageSmoothingQuality='high';
  const win=(i,x,y,k)=>{g.save();g.shadowColor='#000c';g.shadowBlur=60;g.shadowOffsetY=30;g.beginPath();g.roundRect(x,y,1280*k,800*k,12);g.fill();g.restore();g.save();g.beginPath();g.roundRect(x,y,1280*k,800*k,12);g.clip();g.drawImage(i,x,y,1280*k,800*k);g.restore()};
  win(a,60+p*80,120,1-p*.3);win(b,1000-p*80,200,.6+p*.2);a.close();b.close();
  g.fillStyle='#ff5c38';g.beginPath();g.arc(220+p*1200,320+p*300,20,0,7);g.fill();g.fillStyle='#fff';g.font='600 44px system-ui';g.textAlign='center';g.fillText('Search for a company',960,1010);
  const v=new VideoFrame(c,{timestamp:f*1e6/60,duration:1e6/60});enc.encode(v,{keyFrame:f%60==0});v.close();
  while(enc.encodeQueueSize>8)await new Promise(r=>setTimeout(r,1));}
 await enc.flush();const ms=performance.now()-t;return {ms,bytes:chunks.reduce((a,b)=>a+b.length,0),data:await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(new Blob(chunks))})}};
</script>`;

// A blob page has no secure context, so serve it: WebCodecs needs one.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () => new Response(html, { headers: { "content-type": "text/html" } }),
});
const open = async (browser: Browser) => {
  const tab = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  });
  await tab.goto(server.url.href);
  await tab.evaluate("setup()");
  return tab;
};
const report = (name: string, ms: number) =>
  console.log(
    `${name.padEnd(46)} ${(FRAMES / (ms / 1000)).toFixed(0)} frames/s`,
  );

async function screenshots(
  browser: Browser,
  tabs: number,
  format: "jpeg" | "png",
) {
  const pages = await Promise.all(
    Array.from({ length: tabs }, () => open(browser)),
  );
  const sessions = await Promise.all(
    pages.map((tab: Page) => tab.context().newCDPSession(tab)),
  );
  let next = 0;
  const start = performance.now();
  await Promise.all(
    pages.map(async (tab, i) => {
      for (let f = next++; f < FRAMES; f = next++) {
        await tab.evaluate(`seek(${f})`);
        await sessions[i]!.send("Page.captureScreenshot", {
          format,
          quality: format === "jpeg" ? 95 : undefined,
          optimizeForSpeed: true,
        });
      }
    }),
  );
  const ms = performance.now() - start;
  await Promise.all(pages.map((tab) => tab.close()));
  return ms;
}

const launch = () =>
  chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-frame-rate-limit", "--disable-gpu-vsync"],
  });
const [limited, first, second, third] = await Promise.all([
  chromium.launch({ channel: "chrome", headless: true }),
  launch(),
  launch(),
  launch(),
]);
report(
  "screenshots, jpeg, 4 tabs, frame limit on",
  await screenshots(limited, 4, "jpeg"),
);
for (const tabs of [1, 4])
  report(
    `screenshots, jpeg, ${tabs} tabs`,
    await screenshots(first, tabs, "jpeg"),
  );
for (const browsers of [
  [first, second],
  [first, second, third],
]) {
  const start = await Promise.all(
    browsers.map((browser) => screenshots(browser, 3, "jpeg")),
  );
  report(
    `screenshots, jpeg, ${browsers.length} browsers x 3 tabs`,
    Math.max(...start) / browsers.length,
  );
}
const tab = await open(first);
const one = (await tab.evaluate("encode()")) as { ms: number; data: string };
report("canvas + WebCodecs H.264, 1 tab", one.ms);
await Bun.write(`${out}/canvas.h264`, Buffer.from(one.data, "base64"));
const several = await Promise.all([open(first), open(first), open(first)]);
const began = performance.now();
await Promise.all(several.map((each) => each.evaluate("encode()")));
report("canvas + WebCodecs H.264, 3 tabs", (performance.now() - began) / 3);
await Promise.all(
  [limited, first, second, third].map((browser) => browser.close()),
);
await server.stop(true);
console.log(
  await Bun.$`ffprobe -v error -count_frames -show_entries stream=codec_name,profile,width,height,nb_read_frames -of csv=p=0 ${out}/canvas.h264`.text(),
);
