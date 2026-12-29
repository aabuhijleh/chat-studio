import {
  clock,
  type ChatSummary,
  lasted,
  type LogEntry,
  type SavedEvent,
} from "@chat-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, FolderOpenIcon, SparklesIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { call } from "~/session/api";
import { reveal, useGroups } from "~/session/studio";
import { notify } from "~/ui";

import { Button } from "../ui/button";
import { Section, SelectRow } from "./parts";

interface Line {
  at: number;
  who: string;
  text: string;
  ok: boolean;
}

/** A chat as the agent reads it back later: every message, action and result in order. */
function linesOf(events: readonly SavedEvent[]): Line[] {
  const start = events[0]?.at ?? 0;
  const labels = new Map<string, string>();
  return events.flatMap(({ at, event }): Line[] => {
    const line = (who: string, text: string, ok = true) => [
      { at: (at - start) / 1000, who, text, ok },
    ];
    switch (event.type) {
      case "message.sent":
        return line("You", event.message.text);
      case "text.said":
        return line("Agent", event.text);
      case "action.started":
        labels.set(event.id, event.label);
        return line("Agent", event.label);
      case "action.ended":
        return event.ok
          ? []
          : line(
              "Agent",
              `${labels.get(event.id) ?? "An action"} did not work: ${event.note ?? ""}`,
              false,
            );
      case "video.made":
        return line(
          "Video",
          `${event.video.title}, version ${event.video.version}`,
        );
      case "run.ended":
        return event.reason === "done"
          ? []
          : line("Agent", event.error ?? `Run ${event.reason}`, false);
      default:
        return [];
    }
  });
}

function Session({ chat }: { chat: ChatSummary }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[] | null>(null);
  useEffect(() => {
    if (open)
      call("chats.log", { chat: chat.id }).then(
        (events) => setLines(linesOf(events)),
        (error: Error) => notify(error.message),
      );
  }, [open, chat.id, chat.updatedAt]);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-13 w-full cursor-pointer items-center gap-2.5 px-4 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <ChevronRightIcon
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1 truncate text-sm">{chat.title}</span>
        {chat.wrongTurns > 0 && (
          <span className="shrink-0 text-sm text-error-foreground">
            {chat.wrongTurns} wrong {chat.wrongTurns === 1 ? "turn" : "turns"}
          </span>
        )}
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {lasted(chat.secondsWorked)}
        </span>
      </button>
      {open && lines && (
        <ol className="max-h-112 overflow-auto border-t bg-code px-4 py-3 font-mono text-xs leading-6">
          {lines.slice(-400).map((line, index) => (
            <li
              key={index}
              className={cn(
                "flex gap-3 whitespace-pre",
                !line.ok && "text-error-foreground",
              )}
            >
              <span className="w-12 shrink-0 text-end text-muted-foreground tabular-nums">
                {clock(line.at)}
              </span>
              <span className="w-10 shrink-0 text-muted-foreground">
                {line.who}
              </span>
              {line.text.replaceAll("\n", " ").slice(0, 300)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** The newest problems, in the words of the log. */
function Problems() {
  const [entries, setEntries] = useState<readonly LogEntry[] | null>(null);
  useEffect(() => {
    call("app.log", { level: "warn", limit: 30 }).then(
      (found) => setEntries(found.toReversed()),
      () => setEntries([]),
    );
  }, []);
  if (!entries) return null;
  return entries.length === 0 ? (
    <p className="px-4 py-3.5 text-sm text-muted-foreground">
      Nothing went wrong lately.
    </p>
  ) : (
    <ol className="max-h-80 overflow-auto rounded-xl bg-code px-4 py-3 font-mono text-xs leading-6">
      {entries.map((entry, index) => (
        <li key={index} className="flex gap-3 whitespace-pre">
          <span className="shrink-0 text-muted-foreground">
            {new Date(entry.at).toLocaleString([], {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          <span
            className={entry.level === "error" ? "text-error-foreground" : ""}
          >
            {entry.message}
          </span>
        </li>
      ))}
    </ol>
  );
}

const REVIEW =
  "Read my last sessions with the chat-studio command. What went wrong, and what should change? Remember what would help next time.";

export function LogSettings() {
  const navigate = useNavigate();
  const [shown, setShown] = useState(20);
  const chats = useGroups()
    .flatMap((group) => group.chats)
    .toSorted((a, b) => b.updatedAt - a.updatedAt);
  return (
    <>
      <Section
        title="Logs"
        action={
          <Button variant="outline" size="sm" onClick={() => reveal("logs")}>
            <FolderOpenIcon />
            Open
          </Button>
        }
      >
        <SelectRow
          id="keepLogs"
          options={{ "7": "7 days", "30": "30 days", "90": "90 days" }}
        />
        <Problems />
      </Section>
      <Section
        title="Sessions"
        note="Every action and what came of it. The agent can read these to work better next time."
        action={
          <Button
            size="sm"
            onClick={() =>
              void call("chats.create", { text: REVIEW }).then(
                ({ chat }) =>
                  void navigate({
                    to: "/chat/$chatId",
                    params: { chatId: chat },
                  }),
                (error: Error) => notify(error.message),
              )
            }
          >
            <SparklesIcon />
            Find what to improve
          </Button>
        }
      >
        {chats.slice(0, shown).map((chat) => (
          <Session key={chat.id} chat={chat} />
        ))}
        {chats.length > shown && (
          <button
            type="button"
            onClick={() => setShown(shown + 50)}
            className="h-11 w-full cursor-pointer text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            Show more
          </button>
        )}
      </Section>
    </>
  );
}
