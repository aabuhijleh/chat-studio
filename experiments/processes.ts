/** Can we tell, after a crash, which processes an instance started? Marks a tree with an environment variable and looks for it. */
const mark = `CHAT_STUDIO_INSTANCE=probe-${process.pid}`;
const env = { ...process.env, CHAT_STUDIO_INSTANCE: `probe-${process.pid}` };
// A shell that starts a detached process and leaves, as "bun run up" scripts do.
await Bun.spawn(
  [
    "/bin/sh",
    "-c",
    `nohup ${process.execPath} -e 'setTimeout(()=>{},20000)' >/dev/null 2>&1 & nohup /bin/sleep 20 >/dev/null 2>&1 &`,
  ],
  { env },
).exited;
await Bun.sleep(300);
const start = performance.now();
const rows = (await Bun.$`ps -axEww -o pid=,ppid=,lstart=,command=`.text())
  .split("\n")
  .filter((row) => row.includes(mark));
console.log(
  `ps took ${(performance.now() - start).toFixed(0)} ms, found ${rows.length} of 2`,
);
for (const row of rows) {
  console.log(row.slice(0, 110));
  process.kill(Number(row.trim().split(/\s+/)[0]));
}
await Bun.$`pkill -P 1 -x sleep -f "sleep 20"`.nothrow().quiet();
