import { expect, test } from "bun:test";

import { Processes, processTable } from "../src/instance/processes";
import { bench, scratch } from "./kit";

// Not /bin/sleep: a Mac does not show the environment of its own programs.
const WAIT = [process.execPath, "-e", "setTimeout(() => {}, 60_000)"];

test("the list of processes has this one, with its parent, group, start and size", async () => {
  const [first, again] = [await processTable(), await processTable()];
  const own = first.find(({ pid }) => pid === process.pid)!;
  expect(own.parent).toBe(process.ppid);
  expect(own.group).toBeGreaterThan(0);
  expect(own.bytes).toBeGreaterThan(1_000_000);
  // On Linux it must be a count, because a date there moves with the clock.
  expect(own.started).toMatch(
    process.platform === "linux" ? /^\d+$/ : /^\w{3} .* \d{4}$/,
  );
  expect(again.find(({ pid }) => pid === process.pid)!.started).toBe(
    own.started,
  );
});

test("the next start ends a process that left its parent and its group, and nothing else", async () => {
  await using folder = scratch("orphans");
  const { processes, log } = bench(folder.path);
  const other = Bun.spawn(WAIT, { detached: true });
  const child = processes.start(
    [
      process.execPath,
      "-e",
      `const it = Bun.spawn(${JSON.stringify(WAIT)}, { detached: true, stdio: ["ignore", "ignore", "ignore"] });
       it.unref(); console.log(it.pid); process.exit();`,
    ],
    { role: "app", name: "Shell", stdin: "ignore", stdout: "pipe" },
  );
  const orphan = Number(await new Response(child.stdout).text());
  await child.exited;
  const runs = async (pid: number) =>
    (await processTable()).some((row) => row.pid === pid);
  try {
    expect(await runs(orphan)).toBe(true);
    const next = new Processes(folder.path, `test-${crypto.randomUUID()}`, log);
    const ended = await next.sweep(false);
    expect(ended.map(({ pid }) => pid)).toEqual([orphan]);
    expect(await runs(orphan)).toBe(false);
    expect(await runs(other.pid)).toBe(true);
    await next.sweep(true);
  } finally {
    other.kill();
  }
});
