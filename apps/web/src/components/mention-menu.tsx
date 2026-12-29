import { mentionAt, nameOf, type PathEntry } from "@chat-studio/contracts";
import { FileIcon, FolderIcon } from "lucide-react";
import { type KeyboardEvent, type RefObject, useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { call } from "~/session/api";

const LIST = "mention-list";
const NONE: readonly PathEntry[] = [];

/** The paths on this computer that match. An answer that comes late, for older words, is dropped. */
function usePaths(query: string | null): readonly PathEntry[] {
  const [found, setFound] = useState<{
    query: string;
    entries: readonly PathEntry[];
  } | null>(null);
  useEffect(() => {
    if (query === null) return;
    let current = true;
    const timer = setTimeout(() => {
      call("paths.find", { query }).then(
        (entries) => current && setFound({ query, entries }),
        () => current && setFound(null),
      );
    }, 60);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);
  // The last answer stays while the next one is on its way, so the list does not blink.
  return query === null ? NONE : (found?.entries ?? NONE);
}

/** Completes an @path in a text box without taking focus from it. */
export function useMention(
  input: RefObject<HTMLTextAreaElement | null>,
  text: string,
  onText: (text: string) => void,
) {
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const at = mentionAt(text, caret);
  const entries = usePaths(at && at.from !== dismissed ? at.query : null).slice(
    0,
    8,
  );
  const index = Math.min(active, entries.length - 1);

  const place = (value: string, position: number) => {
    onText(value);
    setCaret(position);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(position, position);
    });
  };
  const choose = (entry: PathEntry, deeper = false) => {
    if (!at) return;
    // Tab goes into a folder, Enter takes it.
    const end = deeper && entry.folder ? "/" : " ";
    const before = `${text.slice(0, at.from)}@${entry.path}${end}`;
    setActive(0);
    place(before + text.slice(caret).trimStart(), before.length);
  };

  return {
    entries,
    index,
    choose,
    setActive,
    start: () => {
      const before = text && !/\s$/.test(text) ? `${text} @` : `${text}@`;
      setDismissed(null);
      place(before, before.length);
    },
    inputProps: {
      role: "combobox" as const,
      "aria-autocomplete": "list" as const,
      "aria-expanded": entries.length > 0,
      "aria-controls": entries.length > 0 ? LIST : undefined,
      "aria-activedescendant":
        entries.length > 0 ? `${LIST}-${index}` : undefined,
      onSelect: (event: { currentTarget: HTMLTextAreaElement }) => {
        const { value, selectionStart } = event.currentTarget;
        setCaret(selectionStart);
        if (!mentionAt(value, selectionStart)) setDismissed(null);
      },
    },
    /** True when the key was for the menu. */
    onKeyDown: (event: KeyboardEvent): boolean => {
      if (entries.length === 0 || event.nativeEvent.isComposing) return false;
      if (event.key === "ArrowDown") setActive((index + 1) % entries.length);
      else if (event.key === "ArrowUp")
        setActive((index - 1 + entries.length) % entries.length);
      else if (event.key === "Enter" && !event.shiftKey)
        choose(entries[index]!);
      else if (event.key === "Tab" && !event.shiftKey)
        choose(entries[index]!, true);
      else if (event.key === "Escape") setDismissed(at!.from);
      else return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
  };
}

export function MentionMenu({
  mention,
}: {
  mention: ReturnType<typeof useMention>;
}) {
  if (mention.entries.length === 0) return null;
  return (
    <div
      id={LIST}
      role="listbox"
      aria-label="Files and folders"
      className="dropdown-glass absolute inset-x-0 bottom-full z-30 mb-2 overflow-hidden rounded-xl p-1 shadow-xl"
    >
      {mention.entries.map((entry, index) => (
        <div
          key={entry.path}
          id={`${LIST}-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === mention.index}
          onMouseMove={() => mention.setActive(index)}
          onMouseDown={(event) => {
            event.preventDefault();
            mention.choose(entry);
          }}
          className={cn(
            "flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-sm",
            index === mention.index && "bg-foreground/8",
          )}
        >
          {entry.folder ? (
            <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <FileIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="shrink-0">{nameOf(entry.path)}</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {entry.path}
          </span>
        </div>
      ))}
    </div>
  );
}
