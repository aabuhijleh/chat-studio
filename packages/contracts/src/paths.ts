/** The @word the caret is in, if any. */
export function mentionAt(
  text: string,
  caret: number,
): { from: number; query: string } | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return match
    ? { from: caret - match[1]!.length - 1, query: match[1]! }
    : null;
}

export const nameOf = (path: string) =>
  path.split("/").findLast(Boolean) ?? path;

const MENTION = /(^|\s)@((?:~|\.{1,2})?\/[^\s@]*[\w/-]|[\w-]+(?:\/[\w.-]+)+)/g;

/** Every @path in a message, in order. */
export const mentionsIn = (text: string): string[] =>
  [...text.matchAll(MENTION)].map((match) => match[2]!);

/** Leaves only the last part of each @path, for places too small for a full one. */
export const shortenMentions = (text: string) =>
  text.replace(
    MENTION,
    (_, before: string, path: string) => before + nameOf(path),
  );

/** Turns @paths into links that Markdown shows as chips, and leaves code alone. */
export const linkMentions = (markdown: string) =>
  markdown
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(
            MENTION,
            (_, before: string, path: string) =>
              `${before}[${nameOf(path)}](<mention:${path}>)`,
          ),
    )
    .join("");
