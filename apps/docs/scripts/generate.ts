/**
 * Writes the docs pages that come from the code: the command line and the shortcuts.
 *
 *   bun run docs:pages            Writes them.
 *   bun run docs:pages --check    Fails when one is out of date.
 */
import { join } from "node:path";

import { COMMANDS } from "@chat-studio/cli/commands";
import { markdown } from "@chat-studio/cli/help";
import { appHotkeys, groupOf, type HotkeyId } from "@chat-studio/web/hotkeys";

const DOCS = join(import.meta.dir, "../../../docs/user");

const SIGNS: Record<string, string> = {
  Mod: "⌘",
  Shift: "⇧",
  Alt: "⌥",
  Backspace: "⌫",
};
const keys = (hotkey: string) =>
  hotkey
    .split("+")
    .map((key) => `<kbd>${SIGNS[key] ?? key}</kbd>`)
    .join(" ");

function shortcuts(): string {
  const groups = Map.groupBy(
    Object.entries(appHotkeys) as [
      HotkeyId,
      { hotkey: string; meta: { name: string } },
    ][],
    ([id]) => groupOf(id),
  );
  return [
    "Shortcuts with one letter work when you are not typing. Press <kbd>Esc</kbd> to leave the message box.",
    "",
    "You can change every one of them in **Settings**, under **Shortcuts**. Press <kbd>?</kbd> to open that page.",
    "",
    ...[...groups].flatMap(([title, items]) => [
      `## ${title}`,
      "",
      "| Keys | What they do |",
      "| --- | --- |",
      ...items.map(
        ([, { hotkey, meta }]) => `| ${keys(hotkey)} | ${meta.name} |`,
      ),
      "",
    ]),
  ].join("\n");
}

export const PAGES = {
  "cli.md": {
    title: "Command line",
    description:
      "Every chat-studio command, its flags, its JSON output and its exit codes.",
    body: () => markdown(COMMANDS),
  },
  "shortcuts.md": {
    title: "Shortcuts",
    description: "Every keyboard shortcut in Chat Studio.",
    body: shortcuts,
  },
};

const check = process.argv.includes("--check");
for (const [name, { title, description, body }] of Object.entries(PAGES)) {
  const text = `---\ndescription: ${description}\n---\n\n<!-- Made by apps/docs/scripts/generate.ts. Change the code it describes, not this page. -->\n\n# ${title}\n\n${body().trimEnd()}\n`;
  const file = Bun.file(join(DOCS, name));
  if ((await file.exists()) && (await file.text()) === text) continue;
  if (check) {
    console.error(
      `docs/user/${name} is out of date. Run “bun run docs:pages”.`,
    );
    process.exitCode = 1;
  } else {
    await file.write(text);
    console.log(`Wrote docs/user/${name}`);
  }
}
