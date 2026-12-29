import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { MOST_CHANGES, readNotes } from "../src/updates/notes";
import { commandFor, releasesAfter } from "../src/updates/updates";
import { scratch } from "./kit";
import { studio } from "./studio";

const release = (version: string, body: string | null = "", more = {}) => ({
  tag_name: `v${version}`,
  draft: false,
  prerelease: false,
  published_at: "2026-12-29T12:00:00Z",
  body,
  ...more,
});

let answer: () => Response | Promise<Response>;
let asked = 0;
let github: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  github = Bun.serve({
    port: 0,
    fetch: () => {
      asked++;
      return answer();
    },
  });
});
afterAll(() => github.stop(true));
const from = (version: string, root = "/x/lib/node_modules/chat-studio") => ({
  feed: String(github.url),
  version,
  root,
  works: true,
});

test("the notes of release-please become short plain lines, the most important first", () => {
  const { changes, total } = readNotes(
    [
      "## [0.2.0](https://github.com/a/b/compare/v0.1.0...v0.2.0) (2026-12-29)",
      "",
      "### ⚠ BREAKING CHANGES",
      "",
      "* **server:** move the data folder",
      "",
      "### Bug Fixes",
      "",
      "* keep `captions` apart ([#12](https://x/12)) ([abc1234](https://x/abc)), closes [#9](https://x/9)",
      "",
      "### Features",
      "",
      "* **server:** move the data folder ([#13](https://x/13))",
      "* add a [dark theme](https://x) for &lt;Stage&gt;",
      "* iOS frames",
      "",
      "### Performance Improvements",
      "* draw faster",
    ].join("\r\n"),
  );
  expect(changes).toEqual([
    { kind: "breaking", text: "Move the data folder" },
    { kind: "new", text: "Add a dark theme for <Stage>" },
    { kind: "new", text: "iOS frames" },
    { kind: "fixed", text: "Keep captions apart" },
    { kind: "other", text: "Draw faster" },
  ]);
  expect(total).toBe(5);
});

test("huge, empty and strange notes stay small and safe", () => {
  const many = readNotes(
    `### Bug Fixes\n${Array.from({ length: 5000 }, (_, i) => `* fix ${i}`).join("\n")}\n### Features\n* add one`,
  );
  expect(many.total).toBe(5001);
  expect(many.changes).toHaveLength(MOST_CHANGES);
  expect(many.changes[0]).toEqual({ kind: "new", text: "Add one" });

  const long = readNotes(`* ${"🎬".repeat(100_000)}`).changes[0]!.text;
  expect([...long]).toHaveLength(240);
  expect(long.endsWith("🎬…")).toBe(true);

  expect(readNotes("")).toEqual({ changes: [], total: 0 });
  expect(readNotes("Only words, and no list.").total).toBe(0);
  expect(readNotes("```\n* code\n```\n<!--\n* hidden\n-->").total).toBe(0);
  // Pictures are never loaded, and hidden characters cannot turn the text around.
  expect(readNotes("* ![x](https://spy/x.png)").total).toBe(0);
  expect(readNotes("* safe\u202Etxt\u200B").changes[0]!.text).toBe("Safetxt");
});

test("only finished, newer versions count, in the order of their numbers", () => {
  const versions = releasesAfter("0.9.0", [
    release("0.9.0"),
    release("0.8.0"),
    release("0.9.1", null, { published_at: "not a date" }),
    release("0.10.0"),
    release("0.11.0", "", { draft: true }),
    release("0.12.0", "", { prerelease: true }),
    release("1.0.0-beta.1"),
    { tag_name: "v2.0.0" },
    release("0/../../evil"),
    null,
    "words",
  ]);
  expect(versions.map(({ version }) => version)).toEqual(["0.10.0", "0.9.1"]);
  expect(versions[1]!.publishedAt).toBeNull();
  expect(versions[0]!.url).toBe(
    "https://github.com/aabuhijleh/chat-studio/releases/tag/v0.10.0",
  );
});

test("the command fits the package manager, and what is already installed", () => {
  const all = (root: string) => commandFor(`${root}/chat-studio`, false);
  expect(all("/u/.bun/install/global/node_modules")).toStartWith("bun add -g ");
  expect(all("/opt/homebrew/lib/node_modules")).toStartWith("npm install -g ");
  expect(all("/u/Library/pnpm/global/5/node_modules")).toStartWith(
    "pnpm add -g ",
  );
  expect(all("/tmp/bunx-501-chat-studio@latest/node_modules")).toBe(
    "bunx chat-studio@latest open",
  );
  expect(commandFor("/opt/homebrew/lib/node_modules/chat-studio", true)).toBe(
    "chat-studio open",
  );
});

test("a failed check says why, keeps what was found, and never stops the app", async () => {
  answer = () => Response.json([release("0.2.0", "### Features\n* add it")]);
  await using it = await studio([], { updates: from("0.1.0") });
  const look = () => it.call("app.update", { refresh: true });
  expect((await look()).available?.version).toBe("0.2.0");
  for (const [bad, words] of [
    [() => new Response("", { status: 403 }), "so many questions"],
    [() => new Response("", { status: 500 }), "answered 500"],
    [() => new Response("<html>Sign in</html>"), "sign in"],
    [() => Response.json({ message: "no" }), "not a list"],
  ] as const) {
    answer = bad;
    const { problem, available, checkedAt } = await look();
    expect(problem).toContain(words);
    expect(available?.version).toBe("0.2.0");
    expect(checkedAt).not.toBeNull();
  }
  answer = () => Response.json([]);
  expect(await look()).toMatchObject({ available: null, problem: null });
});

test("many versions are cut to five", async () => {
  answer = () =>
    Response.json(Array.from({ length: 30 }, (_, i) => release(`0.${i}.0`)));
  await using it = await studio([], { updates: from("0.1.0") });
  const { available } = await it.call("app.update", { refresh: true });
  expect(available).toMatchObject({ version: "0.29.0", more: true });
  expect(available!.releases).toHaveLength(5);
});

test("it looks at the start and tells the page, but not when it is off or runs from source", async () => {
  answer = async () => {
    await Bun.sleep(100);
    return Response.json([release("0.2.0")]);
  };
  await using folder = scratch();
  const data = join(folder.path, "data");
  asked = 0;
  {
    await using it = await studio([], { data, updates: from("0.1.0") });
    const { heard } = await it.page();
    for (let i = 0; i < 100 && !heard.some((m) => m.type === "changed"); i++)
      await Bun.sleep(20);
    expect(heard).toContainEqual({ type: "changed", what: "update" });
    // Many who ask at once are one request.
    await Promise.all(
      [1, 2, 3].map(() => it.call("app.update", { refresh: true })),
    );
    expect(asked).toBe(2);
    await it.call("settings.set", { change: { checkUpdates: false } });
  }
  asked = 0;
  {
    await using it = await studio([], { data, updates: from("0.1.0") });
    await Bun.sleep(150);
    expect(asked).toBe(0);
    await it.call("settings.set", { change: { checkUpdates: true } });
    await Bun.sleep(50);
    expect(asked).toBe(1);
  }
  asked = 0;
  await using source = await studio([], {
    updates: { feed: String(github.url) },
  });
  expect(await source.call("app.update", { refresh: true })).toMatchObject({
    works: false,
    available: null,
  });
  expect(asked).toBe(0);
});

test("when the new files are here already, only a restart is missing", async () => {
  answer = () => Response.json([release("0.2.0")]);
  await using folder = scratch();
  const file = join(folder.path, "package.json");
  await Bun.write(file, `{"version":"0.1.0"}`);
  await using it = await studio([], {
    updates: from("0.1.0", folder.path),
  });
  const look = async () =>
    (await it.call("app.update", { refresh: true })).available;
  expect((await look())?.installed).toBe(false);
  await Bun.write(file, `{"version":"0.2.0"}`);
  expect(await look()).toMatchObject({
    installed: true,
    command: "chat-studio open",
  });
  // In the middle of an install the file can be half written.
  await Bun.write(file, `{"vers`);
  expect((await look())?.installed).toBe(false);
});
