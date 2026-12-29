import {
  clock,
  type ChatState,
  formatSize,
  type Item,
  lasted,
  type Message,
  type Video,
} from "@chat-studio/contracts";
import { Link } from "@tanstack/react-router";
import {
  type Range,
  defaultRangeExtractor,
  useVirtualizer,
} from "@tanstack/react-virtual";
import {
  ArrowDownIcon,
  CheckIcon,
  CornerDownRightIcon,
  DownloadIcon,
  FolderOpenIcon,
  InfoIcon,
  ListPlusIcon,
  MessageSquarePlusIcon,
  PlayIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import {
  memo,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { cn } from "~/lib/utils";
import { fileUrl, call } from "~/session/api";
import {
  answerQuestion,
  editDraft,
  reveal,
  undoStyle,
  unqueue,
  useOpen,
} from "~/session/studio";
import { useSetting } from "~/settings";
import { notify } from "~/ui";

import { AttachmentGallery } from "./attachments";
import { focusComposer } from "./composer";
import { FilmPreview } from "./film-preview";
import { CopyButton, Markdown } from "./markdown";
import { Keys, Tip } from "./tip";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { VideoPlayer } from "./video-player";
import { WorkLog } from "./work-log";

function VideoCard({
  chatId,
  video,
  newest,
  latest,
}: {
  chatId: string;
  video: Video;
  /** The newest version of this video. Older ones fold to one line. */
  newest: boolean;
  /** The last video in the chat, which shortcuts act on. */
  latest: boolean;
}) {
  const autoplay = useSetting("autoplay");
  const [open, setOpen] = useState(false);
  const seek = useRef<((time: number) => void) | null>(null);
  const { id, title, version, seconds } = video;
  const chapters = video.chapters.length > 1 ? [...video.chapters] : [];
  const name = `Version ${version}`;
  const pointAt = (time: number) => {
    editDraft(chatId, {
      about: {
        label: `${title}, at ${clock(time)}`,
        video: { id, version, at: Math.round(time * 100) / 100 },
      },
    });
    focusComposer();
  };
  if (!newest && !open) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        <PlayIcon />
        {title}, {name.toLowerCase()}
      </Button>
    );
  }
  return (
    <section aria-label={`${title}, ${name}`} className="flex flex-col gap-2.5">
      <VideoPlayer
        src={fileUrl.video(chatId, id, version)}
        poster={fileUrl.poster(chatId, id, version)}
        size={video}
        length={seconds}
        label={title}
        chapters={chapters}
        autoPlay={autoplay && latest}
        newest={latest}
        seekRef={seek}
        onPoint={pointAt}
      />
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5">
        <h3 className="me-2 text-sm font-medium">
          {title}
          <span className="ms-2 font-normal text-muted-foreground">
            {name}, {clock(seconds)}
            {video.change && `. ${video.change}`}
          </span>
        </h3>
        {chapters.map((chapter) => (
          <Button
            key={chapter.at}
            variant="ghost-muted"
            size="xs"
            onClick={() => seek.current?.(chapter.at)}
          >
            <span className="tabular-nums">{clock(chapter.at)}</span>
            {chapter.label}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={(event) => {
            const element = event.currentTarget
              .closest("section")!
              .querySelector("video")!;
            element.pause();
            pointAt(element.currentTime);
          }}
        >
          <MessageSquarePlusIcon />
          Change this moment
          {latest && <Keys id="video.comment" />}
        </Button>
        <Button
          variant="outline"
          size="sm"
          render={
            <a
              href={`${fileUrl.video(chatId, id, version)}?download=${encodeURIComponent(`${title}, ${name}.mp4`)}`}
              download
            />
          }
        >
          <DownloadIcon />
          Download
          <span className="text-muted-foreground">
            {formatSize(video.bytes)}
          </span>
        </Button>
        <Tip label="Show the file in its folder">
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label="Show the file in its folder"
            onClick={() =>
              reveal("video", { chat: chatId, video: id, version })
            }
          >
            <FolderOpenIcon />
          </Button>
        </Tip>
      </div>
    </section>
  );
}

function StyleCard({
  chatId,
  item,
}: {
  chatId: string;
  item: Extract<Item, { kind: "style" }>;
}) {
  return (
    <section aria-label="Style change" className="flex flex-col gap-2.5">
      <p className="text-[0.9375rem]">
        {item.undone
          ? "The old style is back."
          : "New videos look and sound like this."}
      </p>
      <FilmPreview look={item.undone ? item.before : item.after} />
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => undoStyle(chatId, item.id)}
        >
          <Undo2Icon />
          {item.undone ? "Use the new style" : "Undo"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          render={<Link to="/settings/$page" params={{ page: "look" }} />}
        >
          Adjust it yourself
        </Button>
      </div>
    </section>
  );
}

function Question({
  chatId,
  item,
}: {
  chatId: string;
  item: Extract<Item, { kind: "question" }>;
}) {
  const closed = item.answer !== undefined || item.closed === true;
  return (
    <section
      aria-label="Question from the agent"
      className="rounded-xl border bg-card p-4"
    >
      <h3
        className={cn("text-sm font-medium", item.options.length > 0 && "mb-3")}
      >
        {item.text}
      </h3>
      <div className="flex flex-col gap-1.5">
        {item.options.map((option) => (
          <button
            key={option.label}
            type="button"
            disabled={closed}
            onClick={() => answerQuestion(chatId, item.id, option.label)}
            className="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-start outline-none transition-colors enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{option.label}</span>
              {option.detail && (
                <span className="block text-sm text-muted-foreground">
                  {option.detail}
                </span>
              )}
            </span>
            {item.answer === option.label && (
              <CheckIcon className="size-4 shrink-0" />
            )}
          </button>
        ))}
      </div>
      {closed && item.answer === undefined && (
        <p className="mt-2.5 text-xs text-muted-foreground">
          The agent stopped before you answered.
        </p>
      )}
    </section>
  );
}

function Notice({
  chatId,
  item,
  last,
}: {
  chatId: string;
  item: Extract<Item, { kind: "notice" }>;
  last: boolean;
}) {
  const Icon = item.tone === "error" ? TriangleAlertIcon : InfoIcon;
  return (
    <div
      role={item.tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm",
        item.tone === "error"
          ? "border-error/30 bg-error-surface text-error-foreground"
          : "text-muted-foreground",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1 text-pretty wrap-break-word">
        {item.text}
      </span>
      {item.resumable && last && (
        <Button
          variant="outline"
          size="xs"
          onClick={() =>
            void call("chats.send", {
              chat: chatId,
              text: "Carry on from where you stopped.",
            }).catch((error: Error) => notify(error.message))
          }
        >
          <RotateCcwIcon />
          Carry on
        </Button>
      )}
    </div>
  );
}

function UserMessage({
  chatId,
  message,
}: {
  chatId: string;
  message: Message;
}) {
  return (
    <div className="group/message flex flex-col items-end gap-1.5">
      {message.files && (
        <AttachmentGallery
          files={message.files.map((file) => ({
            ...file,
            key: file.id,
            url: fileUrl.upload(chatId, file),
          }))}
        />
      )}
      {(message.text || message.about) && (
        <div className="max-w-[80%] rounded-2xl bg-message px-4 py-2.5 text-message-foreground">
          {message.about && (
            <div className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <CornerDownRightIcon className="size-3.5 shrink-0" />
              {message.about.label}
            </div>
          )}
          {message.text && (
            <Markdown className="text-[0.9375rem] [&_p]:whitespace-pre-line">
              {message.text}
            </Markdown>
          )}
        </div>
      )}
      {message.text && (
        <span className="-my-1 opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100">
          <CopyButton text={() => message.text} label="Copy message" />
        </span>
      )}
    </div>
  );
}

/** Draws again only when its own item changes. Items that stay the same keep their identity. */
const Entry = memo(function Entry({
  chatId,
  item,
  video,
  newest,
  latest,
  last,
}: {
  chatId: string;
  item: Item;
  video: Video | undefined;
  newest: boolean;
  latest: boolean;
  last: boolean;
}) {
  switch (item.kind) {
    case "user":
      return <UserMessage chatId={chatId} message={item.message} />;
    case "text":
      return <Markdown className="text-[0.9375rem]">{item.text}</Markdown>;
    case "work":
      return <WorkLog chatId={chatId} work={item} />;
    case "question":
      return <Question chatId={chatId} item={item} />;
    case "video":
      return video ? (
        <VideoCard
          chatId={chatId}
          video={video}
          newest={newest}
          latest={latest}
        />
      ) : null;
    case "style":
      return <StyleCard chatId={chatId} item={item} />;
    case "notice":
      return <Notice chatId={chatId} item={item} last={last} />;
  }
});

function Queued({ chatId, message }: { chatId: string; message: Message }) {
  return (
    <div className="flex justify-end">
      <div className="flex max-w-[80%] items-start gap-2 rounded-2xl border border-dashed px-4 py-2.5 text-sm text-muted-foreground">
        <ListPlusIcon className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0">
          <span className="block text-xs">Sends when the agent is done</span>
          <span className="wrap-break-word whitespace-pre-line">
            {message.text || `${message.files?.length} files`}
          </span>
        </span>
        <Button
          variant="ghost-muted"
          size="icon-micro"
          aria-label="Take this message back"
          onClick={() => unqueue(chatId, message.id)}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  );
}

/** What the agent writes or makes right now, before it is part of the chat. */
function Now({ chat }: { chat: ChatState }) {
  const live = useOpen((value) => value.live);
  const [since] = useState(() => Date.now());
  if (!chat.run) return null;
  if (live.waiting)
    return (
      <p className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <Spinner size="md" />
        Waits until another agent is done
      </p>
    );
  if (live.job)
    return (
      <div className="flex flex-col gap-1.5 text-sm" role="status">
        <span className="flex justify-between gap-3">
          {live.job.label}
          <span className="text-muted-foreground tabular-nums">
            {Math.round(live.job.share * 100)}%
          </span>
        </span>
        <span className="h-1 overflow-hidden rounded-full bg-foreground/10">
          <span
            className="block h-full rounded-full bg-info transition-[width] duration-200"
            style={{ width: `${live.job.share * 100}%` }}
          />
        </span>
      </div>
    );
  if (live.text)
    return <Markdown className="text-[0.9375rem]">{live.text}</Markdown>;
  const open = chat.items.at(-1);
  if (chat.hold !== "none" || chat.question || open?.kind === "work")
    return null;
  return (
    <p
      className="flex items-center gap-2.5 text-sm text-muted-foreground"
      data-since={lasted((Date.now() - since) / 1000)}
    >
      <Spinner size="md" />
      Thinking
    </p>
  );
}

const ESTIMATE: Record<Item["kind"], number> = {
  user: 72,
  text: 96,
  work: 52,
  question: 210,
  video: 540,
  style: 520,
  notice: 64,
};

export function Timeline({ chat }: { chat: ChatState }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const stick = useRef(true);
  const { items, queue, videos, id } = chat;
  const count = items.length + queue.length + 1;

  const newest = useMemo(() => {
    const versions = new Map<string, number>();
    for (const video of videos)
      versions.set(
        video.id,
        Math.max(video.version, versions.get(video.id) ?? 0),
      );
    return versions;
  }, [videos]);
  const latest = useMemo(
    () => items.findLast((item) => item.kind === "video")?.id,
    [items],
  );

  // A playing video stays on the page when it scrolls away, so its sound goes on.
  const playing = useRef<number | null>(null);
  const rangeExtractor = useCallback((range: Range) => {
    const list = defaultRangeExtractor(range);
    const keep = playing.current;
    return keep === null || list.includes(keep)
      ? list
      : [...list, keep].sort((a, b) => a - b);
  }, []);

  const virtual = useVirtualizer({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => {
      const item = items[index];
      return item ? ESTIMATE[item.kind] : index === count - 1 ? 1 : 80;
    },
    getItemKey: (index) =>
      items[index]?.id ?? queue[index - items.length]?.id ?? "now",
    overscan: 6,
    gap: 20,
    paddingStart: 24,
    paddingEnd: 32,
    rangeExtractor,
    initialOffset: () => 1e9,
  });
  const height = virtual.getTotalSize();
  const toEnd = (behavior: ScrollBehavior = "auto") => {
    const element = scroller.current;
    element?.scrollTo({ top: element.scrollHeight, behavior });
  };

  const sent = items.findLast((item) => item.kind === "user")?.id;
  useLayoutEffect(() => {
    stick.current = true;
    toEnd();
  }, [sent]);
  // Growing content keeps the end in view, but only while you are at the end.
  useLayoutEffect(() => {
    if (stick.current) toEnd();
  }, [height, count]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      if (stick.current) toEnd();
    });
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, []);

  const render = (index: number): ReactNode => {
    const item = items[index];
    if (item) {
      const video =
        item.kind === "video"
          ? videos.find(
              (each) => each.id === item.video && each.version === item.version,
            )
          : undefined;
      return (
        <Entry
          chatId={id}
          item={item}
          video={video}
          newest={video !== undefined && newest.get(video.id) === video.version}
          latest={item.id === latest}
          last={index === items.length - 1}
        />
      );
    }
    const message = queue[index - items.length];
    return message ? (
      <Queued chatId={id} message={message} />
    ) : (
      <Now chat={chat} />
    );
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        data-timeline
        className="topbar-scroll-fade h-full overflow-y-auto overscroll-contain [overflow-anchor:none]"
        // Only you can leave the end. Content that grows cannot push you away from it.
        onWheel={(event) => {
          if (event.deltaY < 0) stick.current = false;
        }}
        onTouchMove={() => {
          stick.current = false;
        }}
        onKeyDown={(event) => {
          if (["ArrowUp", "PageUp", "Home"].includes(event.key))
            stick.current = false;
        }}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          const end = scrollHeight - scrollTop - clientHeight < 60;
          if (end) stick.current = true;
          setAtEnd(end || stick.current);
        }}
        onPlayCapture={(event) => {
          playing.current = Number(
            (event.target as Element).closest<HTMLElement>("[data-index]")
              ?.dataset.index ?? NaN,
          );
        }}
        onPauseCapture={() => {
          playing.current = null;
        }}
      >
        <div className="relative w-full" style={{ height }}>
          {virtual.getVirtualItems().map((row) => (
            <div
              key={row.key}
              ref={virtual.measureElement}
              data-index={row.index}
              className="absolute inset-x-0 top-0 mx-auto flex w-full max-w-(--chat-content-max-width) flex-col px-5"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              {render(row.index)}
            </div>
          ))}
        </div>
      </div>
      {!atEnd && (
        <Button
          variant="glass"
          size="sm-pill"
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2"
          onClick={() => {
            stick.current = true;
            toEnd();
          }}
        >
          <ArrowDownIcon />
          Latest
        </Button>
      )}
    </div>
  );
}
