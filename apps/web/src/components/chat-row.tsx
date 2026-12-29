import {
  ago,
  type ChatSummary,
  describeTurn,
  lasted,
  type MadeVideo,
  type TurnView,
} from "@chat-studio/contracts";
import { Link } from "@tanstack/react-router";
import {
  ClockIcon,
  FilmIcon,
  FolderIcon,
  FolderXIcon,
  GitBranchIcon,
  ListPlusIcon,
  type LucideIcon,
  PaperclipIcon,
  PauseIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  Trash2Icon,
  UndoIcon,
} from "lucide-react";
import { memo, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { fileUrl } from "~/session/api";
import { togglePause, togglePin, useOpen, useSummary } from "~/session/studio";
import { updateUi } from "~/ui";

import { TurnDot } from "./turn-dot";
import { Button } from "./ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { useSecond } from "./use-now";

const count = (value: number, one: string, many = `${one}s`) =>
  `${value} ${value === 1 ? one : many}`;

const Poster = ({
  chat,
  video,
  className,
}: {
  chat: string;
  video: MadeVideo;
  className?: string;
}) => (
  <img
    src={fileUrl.poster(chat, video.id, video.version)}
    alt=""
    loading="lazy"
    decoding="async"
    className={cn(
      "aspect-video shrink-0 rounded-sm bg-foreground/5 object-cover ring-1 ring-foreground/10",
      className,
    )}
  />
);

/** The newest video, with one edge per extra video behind it. */
function Posters({ chat }: { chat: ChatSummary }) {
  const newest = chat.videos.at(-1);
  if (!newest) return null;
  const several = chat.videos.length > 1;
  return (
    <span className={cn("relative mt-0.5 shrink-0", several && "me-1 mt-1.5")}>
      {several && (
        <span className="absolute inset-0 translate-x-1 -translate-y-1 rounded-sm bg-foreground/20 ring-1 ring-sidebar" />
      )}
      <Poster chat={chat.id} video={newest} className="relative w-14" />
    </span>
  );
}

function Fact({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
      <Icon aria-hidden="true" className="size-3" />
      <span aria-hidden="true">{children}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

const statusOf = (view: TurnView, { progress, videos }: ChatSummary) => {
  if (view.group === "working" && progress)
    return `${progress.step}/${progress.steps} · ${view.title}`;
  if (view.group === "done")
    return videos.length > 0 ? "Video ready" : "Answered";
  return view.title;
};

function Detail({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <Icon className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
      <span className="min-w-0 wrap-break-word text-foreground/75">
        {children}
      </span>
    </div>
  );
}

function ChatCard({ chat, view }: { chat: ChatSummary; view: TurnView }) {
  const { place, videos } = chat;
  return (
    <div className="flex w-68 flex-col gap-2.5 py-1.5 text-start text-xs">
      <div className="text-sm font-medium text-pretty">{chat.title}</div>
      <div className="flex items-start gap-2">
        <span className="flex h-4 items-center px-0.5">
          <TurnDot tone={view.tone} />
        </span>
        <span className="min-w-0">
          {view.title}
          {view.detail && (
            <span className="block text-muted-foreground">{view.detail}</span>
          )}
        </span>
      </div>
      {videos.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {videos.slice(-4).map((video) => (
            <div key={video.id} className="flex items-center gap-2.5">
              <Poster chat={chat.id} video={video} className="w-18" />
              <span className="min-w-0">
                <span className="block truncate">{video.title}</span>
                <span className="text-muted-foreground">
                  Version {video.version}, {Math.round(video.seconds)} seconds
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
        {place ? (
          <Detail icon={FolderIcon}>{place.worktree}</Detail>
        ) : (
          <Detail icon={FolderXIcon}>No project</Detail>
        )}
        {place?.branch && (
          <Detail icon={GitBranchIcon}>
            {place.branch}
            {!place.main && ", in its own worktree"}
          </Detail>
        )}
        {chat.secondsWorked > 0 && (
          <Detail icon={ClockIcon}>
            Agent worked for {lasted(chat.secondsWorked)}
          </Detail>
        )}
        {chat.wrongTurns > 0 && (
          <Detail icon={UndoIcon}>
            {count(chat.wrongTurns, "wrong turn")}, corrected on its own
          </Detail>
        )}
        {chat.files > 0 && (
          <Detail icon={PaperclipIcon}>
            {count(chat.files, "file")} from you
          </Detail>
        )}
        {chat.queued > 0 && (
          <Detail icon={ListPlusIcon}>
            {count(chat.queued, "message")} waiting for the agent
          </Detail>
        )}
      </div>
    </div>
  );
}

const hasFactsLine = (
  { videos, files, queued, place }: ChatSummary,
  showProject: boolean,
) =>
  showProject ||
  (place !== null && !place.main) ||
  videos.length > 0 ||
  files > 0 ||
  queued > 0;

/**
 * How tall a row is, in rem. The list needs it for thousands of rows that are not on the page.
 * Every line in a row has a fixed height, so this is exact: padding, title, state, progress, facts.
 */
export const rowHeight = (chat: ChatSummary, showProject: boolean) =>
  1.125 +
  1.25 +
  1.25 +
  (chat.progress ? 0.625 : 0) +
  (hasFactsLine(chat, showProject) ? 1.25 : 0);

/** Counts up while the agent works, on its own, so nothing else is drawn each second. */
function Elapsed({ chat }: { chat: ChatSummary }) {
  const now = useSecond();
  return lasted(
    chat.secondsWorked + (chat.since ? (now - chat.since) / 1000 : 0),
  );
}

/** One chat in the sidebar. It listens to its own chat only. */
export const ChatRow = memo(function ChatRow({
  id,
  now,
  showProject,
}: {
  id: string;
  now: number;
  showProject: boolean;
}) {
  const chat = useSummary(id);
  const open = useOpen((value) => value.id === id);
  if (!chat) return null;
  const view = describeTurn(chat);
  const { videos, files, queued, progress, place } = chat;
  const canPause = chat.turn === "working" || chat.turn === "paused";
  const elsewhere = place && !place.main;
  const hasFacts = hasFactsLine(chat, showProject);
  return (
    <div className="group/row relative pb-0.5" data-chat-row={id}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              to="/chat/$chatId"
              params={{ chatId: id }}
              aria-current={open ? "page" : undefined}
              className={cn(
                "flex w-full items-start gap-2 rounded-(--control-radius) px-2.5 py-2 text-start text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                open && "bg-sidebar-row-active",
              )}
            />
          }
        >
          <span className="flex h-5 items-center">
            <TurnDot tone={view.tone} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex h-5 items-center gap-2">
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-sm text-sidebar-foreground",
                  view.group === "done" ? "font-normal" : "font-medium",
                )}
              >
                {chat.title}
              </span>
              <span
                className={cn(
                  "shrink-0 text-end tabular-nums group-focus-within/row:invisible group-hover/row:invisible",
                  canPause
                    ? "group-focus-within/row:min-w-18 group-hover/row:min-w-18"
                    : "group-focus-within/row:min-w-12 group-hover/row:min-w-12",
                )}
              >
                {chat.turn === "working" ? (
                  <Elapsed chat={chat} />
                ) : (
                  ago(chat.updatedAt, now)
                )}
              </span>
            </span>
            <span className="flex items-start gap-2">
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block truncate leading-5",
                    view.tone === "working" && "text-info-foreground",
                    view.tone === "needs-you" && "text-warning-foreground",
                    view.tone === "ready" && "text-success-foreground",
                  )}
                >
                  {statusOf(view, chat)}
                </span>
                {progress && (
                  <span className="my-1 block h-0.5 overflow-hidden rounded-full bg-foreground/10">
                    <span
                      className={cn(
                        "block h-full rounded-full transition-[width] duration-500",
                        chat.turn === "working" ? "bg-info" : "bg-warning",
                      )}
                      style={{
                        width: `${(progress.step / progress.steps) * 100}%`,
                      }}
                    />
                  </span>
                )}
                {hasFacts && (
                  <span className="flex h-5 items-center gap-2.5">
                    {showProject && (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        {place ? (
                          <FolderIcon className="size-3 shrink-0" />
                        ) : (
                          <FolderXIcon className="size-3 shrink-0" />
                        )}
                        <span className="truncate">
                          {place?.name ?? "No project"}
                        </span>
                      </span>
                    )}
                    {elsewhere && (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <GitBranchIcon className="size-3 shrink-0" />
                        <span className="truncate">
                          {place.branch ?? "no branch"}
                        </span>
                      </span>
                    )}
                    {videos.length > 0 && (
                      <Fact
                        icon={FilmIcon}
                        label={count(videos.length, "video")}
                      >
                        {videos.length}
                      </Fact>
                    )}
                    {files > 0 && (
                      <Fact icon={PaperclipIcon} label={count(files, "file")}>
                        {files}
                      </Fact>
                    )}
                    {queued > 0 && (
                      <Fact
                        icon={ListPlusIcon}
                        label={count(queued, "waiting message")}
                      >
                        {queued}
                      </Fact>
                    )}
                  </span>
                )}
              </span>
              <Posters chat={chat} />
            </span>
          </span>
        </TooltipTrigger>
        <TooltipPopup
          side="right"
          align="start"
          sideOffset={8}
          describesTrigger={false}
        >
          <ChatCard chat={chat} view={view} />
        </TooltipPopup>
      </Tooltip>
      <span className="absolute end-1.5 top-1.5 flex opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
        {canPause && (
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={
              chat.turn === "paused"
                ? `Resume ${chat.title}`
                : `Pause ${chat.title}`
            }
            onClick={() => togglePause(id)}
          >
            {chat.turn === "paused" ? <PlayIcon /> : <PauseIcon />}
          </Button>
        )}
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={chat.pinned ? `Unpin ${chat.title}` : `Pin ${chat.title}`}
          onClick={() => togglePin(id)}
        >
          {chat.pinned ? <PinOffIcon /> : <PinIcon />}
        </Button>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={`Delete ${chat.title}`}
          onClick={() => updateUi({ deleting: id })}
        >
          <Trash2Icon />
        </Button>
      </span>
    </div>
  );
});
