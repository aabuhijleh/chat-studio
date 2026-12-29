/** Where should chats live? 5,000 chats, one of them with 5,000 items, written and read both ways. */
import { Database } from "bun:sqlite";
import { mkdir, open, readdir, rm } from "node:fs/promises";

const dir = `${process.env.TMPDIR ?? "/tmp"}/chat-studio-storage-${process.pid}`;
await mkdir(`${dir}/log`, { recursive: true });
const CHATS = 5000,
  ITEMS = 5000;
const event = (n: number) =>
  JSON.stringify({
    type: "action.ended",
    id: `a${n}`,
    at: Date.now(),
    label: "Clicking Publish",
    detail: "getByRole('button', { name: 'Publish' })".repeat(3),
    ok: true,
  });
const report = (name: string, ms: number) =>
  console.log(`${name.padEnd(52)} ${ms.toFixed(2)} ms`);
const time = async (name: string, run: () => unknown) => {
  const t = performance.now();
  await run();
  report(name, performance.now() - t);
};

const connect = () => {
  const db = new Database(`${dir}/chats.sqlite`, {
    create: true,
    strict: true,
  });
  db.run("pragma journal_mode = wal");
  db.run("pragma synchronous = normal");
  return db;
};
let db = connect();
db.run(
  "create table events (chat text, seq integer, body text, primary key (chat, seq)) without rowid",
);
db.run(
  "create table chats (id text primary key, updated integer, summary text)",
);
const add = db.query("insert into events values (?, ?, ?)");
const summary = JSON.stringify({
  title: "Send an invoice, end to end",
  turn: "yours",
  videos: [{ id: "v", title: "Invoice", version: 2, seconds: 22 }],
  project: "~/code/app",
});
await time("sqlite: seed", () =>
  db.transaction(() => {
    const row = db.query("insert into chats values (?, ?, ?)");
    for (let c = 0; c < CHATS; c++) {
      row.run(`c${c}`, c, summary);
      for (let i = 0; i < 20; i++) add.run(`c${c}`, i, event(i));
    }
    for (let i = 0; i < ITEMS; i++) add.run("big", i, event(i));
  })(),
);
{
  const start = performance.now();
  for (let i = 0; i < 1000; i++) add.run("live", i, event(i));
  report(
    "sqlite: append one event (mean of 1,000 commits)",
    (performance.now() - start) / 1000,
  );
}
db.close();
await time("sqlite: open and list 5,000 chats", () => {
  db = connect();
  return db
    .query("select * from chats order by updated desc")
    .all()
    .map((r) => JSON.parse((r as { summary: string }).summary));
});
await time("sqlite: read a 5,000-item chat", () =>
  db
    .query("select body from events where chat = 'big' order by seq")
    .all()
    .map((r) => JSON.parse((r as { body: string }).body)),
);
db.close();

await time("files: seed", async () => {
  for (let c = 0; c < CHATS; c += 100)
    await Promise.all(
      Array.from({ length: 100 }, (_, k) =>
        Bun.write(
          `${dir}/log/c${c + k}.jsonl`,
          Array.from({ length: 20 }, (_, i) => event(i)).join("\n"),
        ),
      ),
    );
  await Bun.write(
    `${dir}/log/big.jsonl`,
    Array.from({ length: ITEMS }, (_, i) => event(i)).join("\n"),
  );
});
{
  const file = await open(`${dir}/log/live.jsonl`, "a");
  const start = performance.now();
  for (let i = 0; i < 200; i++) {
    await file.write(`${event(i)}\n`);
    await file.datasync();
  }
  report(
    "files: append one event with a sync (mean of 200)",
    (performance.now() - start) / 200,
  );
  await file.close();
}
await time("files: open and list 5,000 chats (read each log)", async () => {
  const names = await readdir(`${dir}/log`);
  for (let i = 0; i < names.length; i += 200)
    await Promise.all(
      names
        .slice(i, i + 200)
        .map(async (n) =>
          (await Bun.file(`${dir}/log/${n}`).text())
            .split("\n")
            .map((l) => l && JSON.parse(l)),
        ),
    );
});
await time("files: read a 5,000-item chat", async () =>
  (await Bun.file(`${dir}/log/big.jsonl`).text())
    .split("\n")
    .map((l) => JSON.parse(l)),
);

// Does a killed writer lose what it said it saved?
db = connect();
const writer = Bun.spawn(
  [
    process.execPath,
    "-e",
    `const {Database}=require("bun:sqlite");const db=new Database("${dir}/chats.sqlite");db.run("pragma busy_timeout=2000");const q=db.query("insert into events values ('kill',?,'{}')");for(let i=0;;i++){q.run(i);console.log(i)}`,
  ],
  { stdout: "pipe" },
);
let said = "";
const reading = (async () => {
  for await (const part of writer.stdout)
    said += new TextDecoder().decode(part);
})();
await Bun.sleep(400);
writer.kill("SIGKILL");
await reading;
const last = Number(said.trim().split("\n").at(-1));
const kept = (
  db.query("select max(seq) as n from events where chat = 'kill'").get() as {
    n: number;
  }
).n;
console.log(
  `killed writer said it saved ${last + 1} events, the file holds ${kept + 1}`,
);
db.close();
await rm(dir, { recursive: true });
