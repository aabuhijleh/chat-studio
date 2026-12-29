import {
  lasted,
  type WorkEntry,
  type WorkItem,
  type WorkStep,
} from "@chat-studio/contracts";
import {
  CheckIcon,
  ChevronRightIcon,
  CodeIcon,
  EyeIcon,
  MessageSquarePlusIcon,
  XIcon,
} from "lucide-react";
import { memo, useState } from "react";

import { cn } from "~/lib/utils";
import { backToLive, editDraft, reviewMoment, useOpen } from "~/session/studio";
import { useSetting } from "~/settings";
import { updateUi } from "~/ui";

import { focusComposer } from "./composer";
import { Tip } from "./tip";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Action = Extract<WorkEntry, { kind: "action" }>;
const actionsOf = (step: WorkStep) =>
  step.entries.filter((entry): entry is Action => entry.kind === "action");

const look = (action: Action | undefined) => {
  if (!action?.moment) return;
  updateUi({ windows: true });
  reviewMoment(action.id);
};

/** What each action led to. Long steps show their newest lines, and the rest on request. */
const NOTES = 6;

const Step = memo(function Step({
  chatId,
  view,
  live,
}: {
  chatId: string;
  view: WorkStep;
  live: boolean;
}) {
  const showReasons = useSetting("showReasons");
  const showFailedTries = useSetting("showFailedTries");
  const actions = actionsOf(view);
  const looking = useOpen(
    ({ review }) => review !== null && actions.some(({ id }) => id === review),
  );
  const [detail, setDetail] = useState(false);
  const [all, setAll] = useState(false);
  const now = live ? actions.at(-1) : undefined;
  const shown = actions.findLast(({ moment }) => moment);
  const lines = view.entries.filter(
    (entry) =>
      entry.kind === "said" ||
      (entry.ok === false && showFailedTries) ||
      (entry.ok === true && entry.note),
  );
  const hidden = all ? 0 : Math.max(0, lines.length - NOTES);
  return (
    <li
      className={cn(
        "group/step rounded-lg px-2 py-1.5 transition-colors",
        looking ? "bg-primary/14" : "hover:bg-accent",
      )}
    >
      <div className="flex min-h-6 items-center gap-2.5">
        {live ? (
          <Spinner size="md" className="shrink-0 text-info-foreground" />
        ) : (
          <CheckIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <button
          type="button"
          className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => (live ? backToLive() : look(shown))}
        >
          {view.title}
        </button>
        <span
          className={cn(
            "flex opacity-0 group-focus-within/step:opacity-100 group-hover/step:opacity-100 pointer-coarse:opacity-100",
            looking && "opacity-100",
          )}
        >
          {shown && (
            <Tip label="See this moment">
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label="See this moment"
                onClick={() => look(shown)}
              >
                <EyeIcon />
              </Button>
            </Tip>
          )}
          <Tip label="Point at this step in a message">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Point at this step in a message"
              onClick={() => {
                const last = actions.at(-1);
                editDraft(chatId, {
                  about: {
                    label: `The step “${view.title}”`,
                    ...(last && { action: last.label }),
                  },
                });
                focusComposer();
              }}
            >
              <MessageSquarePlusIcon />
            </Button>
          </Tip>
          <Tip label={detail ? "Hide exact actions" : "Show exact actions"}>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Exact actions"
              aria-expanded={detail}
              onClick={() => setDetail(!detail)}
            >
              <CodeIcon />
            </Button>
          </Tip>
        </span>
      </div>
      <div className="ms-6.5 flex flex-col gap-0.5 text-sm text-muted-foreground">
        {hidden > 0 && (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="cursor-pointer self-start rounded-sm text-start text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {hidden} earlier
          </button>
        )}
        {lines.slice(hidden).map((entry) =>
          entry.kind === "said" ? (
            <p key={entry.id} className="text-pretty text-foreground/85">
              {entry.text}
            </p>
          ) : (
            <button
              key={entry.id}
              type="button"
              disabled={!entry.moment}
              onClick={() => look(entry)}
              className="flex items-start gap-1.5 rounded-sm text-start outline-none enabled:cursor-pointer enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {entry.ok === false && (
                <XIcon className="mt-0.75 size-3.5 shrink-0 text-error-foreground" />
              )}
              <span className="min-w-0 wrap-break-word">
                {entry.ok === false
                  ? `${entry.label}: ${entry.note?.split("\n")[0] ?? "it did not work"}`
                  : `${entry.label}: ${entry.note}`}
              </span>
            </button>
          ),
        )}
        {now?.ok === null && (
          <div className="live-line" aria-live="polite">
            <span className="text-foreground">{now.label}</span>
            {showReasons && now.why && (
              <span className="block text-muted-foreground">{now.why}</span>
            )}
          </div>
        )}
        {detail && (
          <pre className="mt-1.5 mb-1 max-h-96 overflow-auto rounded-md border bg-code px-3 py-2 font-mono text-xs leading-relaxed text-foreground">
            {actions
              .map(({ label, detail, ok, note }) =>
                [`# ${label}`, detail, ok === false && note]
                  .filter(Boolean)
                  .join("\n"),
              )
              .join("\n\n")}
          </pre>
        )}
      </div>
    </li>
  );
});

/** What the agent did. Open while it works, folded into one line when it is done. */
export const WorkLog = memo(function WorkLog({
  chatId,
  work,
}: {
  chatId: string;
  work: WorkItem;
}) {
  const [open, setOpen] = useState(false);
  const wrong = work.steps
    .flatMap(actionsOf)
    .filter(({ ok }) => ok === false).length;
  const done = work.endedAt !== null;
  return (
    <div>
      {done && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md pe-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRightIcon
            className={cn("size-4 transition-transform", open && "rotate-90")}
          />
          Worked for {lasted((work.endedAt! - work.startedAt) / 1000)}
          <span aria-hidden>·</span>
          <span>
            {work.steps.length} {work.steps.length === 1 ? "step" : "steps"}
            {wrong > 0 &&
              `, ${wrong} wrong ${wrong === 1 ? "turn" : "turns"} fixed`}
          </span>
        </button>
      )}
      {(!done || open) && (
        <ol className={cn("-mx-2 flex flex-col gap-0.5", done && "mt-1")}>
          {work.steps.map((view, index) => (
            <Step
              key={index}
              chatId={chatId}
              view={view}
              live={!done && index === work.steps.length - 1}
            />
          ))}
        </ol>
      )}
    </div>
  );
});
