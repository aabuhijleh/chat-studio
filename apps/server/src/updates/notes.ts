import type { ChangeKind, Release } from "@chat-studio/contracts";

/** A release can list hundreds of changes. These are enough to decide, and GitHub has the rest. */
export const MOST_CHANGES = 12;
const LONGEST = 240;
const ORDER: ChangeKind[] = ["breaking", "new", "fixed", "other"];

const kindOf = (heading: string): ChangeKind =>
  /breaking/i.test(heading)
    ? "breaking"
    : /feature|^new\b|added/i.test(heading)
      ? "new"
      : /fix/i.test(heading)
        ? "fixed"
        : "other";

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&amp;": "&",
};

/** The words of one line, without Markdown, links to commits, or characters that change how text is shown. */
function plain(line: string): string {
  const text = line
    .replace(/,?\s*(?:closes|fixes|refs)\s+\[#\d+\]\(.*$/i, "")
    .replaceAll(/\s*\(\[[^\]]*\]\([^)]*\)\)/g, "")
    // The scope names a part of the code, which says nothing to the person who reads this.
    .replace(/^\*\*[^*]+:\*\*\s*/, "")
    .replaceAll(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replaceAll(/\*\*|`/g, "")
    .replaceAll(/\\([\\*_`[\]<>#])/g, "$1")
    .replaceAll(/&(?:lt|gt|quot|#39|amp);/g, (each) => ENTITIES[each]!)
    .replaceAll(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replaceAll(/[\s\p{Cc}]+/gu, " ")
    .trim()
    // A title starts with a small letter. A name such as “iOS” keeps its own.
    .replace(
      /^[a-z]+(?=\s|$)/,
      (word) => word[0]!.toUpperCase() + word.slice(1),
    );
  const letters = [...text];
  return letters.length > LONGEST
    ? `${letters
        .slice(0, LONGEST - 1)
        .join("")
        .trimEnd()}…`
    : text;
}

/** Reads the notes that release-please writes, and the ones a person edited, into short plain lines. */
export function readNotes(body: string): Pick<Release, "changes" | "total"> {
  const found = new Map<string, ChangeKind>();
  let kind: ChangeKind = "other";
  let code = false;
  for (const line of body.replaceAll(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) code = !code;
    if (code) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line)?.[1];
    if (heading !== undefined) {
      kind = kindOf(heading);
      continue;
    }
    // A line further in only explains the one above it.
    const text = plain(/^ ?[*+-]\s+(.*)$/.exec(line)?.[1] ?? "");
    if (!text) continue;
    // A breaking change is listed twice: as what it is, and as breaking.
    const known = found.get(text);
    if (!known || ORDER.indexOf(kind) < ORDER.indexOf(known))
      found.set(text, kind);
  }
  const changes = [...found]
    .map(([text, kind]) => ({ kind, text }))
    .toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return { changes: changes.slice(0, MOST_CHANGES), total: changes.length };
}
