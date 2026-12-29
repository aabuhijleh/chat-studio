import { extensionOf, formatSize } from "@chat-studio/contracts";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileIcon,
  FileTextIcon,
  MusicIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import type { Shown } from "~/session/attachments";

import { Markdown } from "./markdown";
import { Button } from "./ui/button";
import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import { VideoPlayer } from "./video-player";

const PREVIEW_BYTES = 300_000;

function parseCsv(text: string, separator: string): string[][] {
  const rows: string[][] = [[]];
  let value = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') value += text[++i];
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === separator || char === "\n") {
      rows.at(-1)!.push(value.replace(/\r$/, ""));
      value = "";
      if (char === "\n") rows.push([]);
    } else value += char;
  }
  rows.at(-1)!.push(value);
  return rows.filter((row) => row.some(Boolean));
}

function TextPreview({ file }: { file: Shown }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void fetch(file.url)
      .then((response) => response.blob())
      .then((blob) => blob.slice(0, PREVIEW_BYTES).text())
      .then((value) => current && setText(value));
    return () => {
      current = false;
    };
  }, [file.url]);

  if (text === null)
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  const extension = extensionOf(file.name);
  const cut = file.size > PREVIEW_BYTES && (
    <p className="mt-3 text-xs text-muted-foreground">
      This shows the first {formatSize(PREVIEW_BYTES)}. Download the file to see
      it all.
    </p>
  );
  if (extension === "csv" || extension === "tsv") {
    const [head = [], ...rows] = parseCsv(
      text,
      extension === "csv" ? "," : "\t",
    );
    return (
      <div className="overflow-auto p-5">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr>
              {head.map((cell, index) => (
                <th
                  key={index}
                  className="border-b px-3 py-2 text-start font-semibold whitespace-nowrap"
                >
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 500).map((row, index) => (
              <tr key={index} className="border-b border-border/60">
                {row.map((cell, column) => (
                  <td key={column} className="px-3 py-1.5 whitespace-nowrap">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {cut}
      </div>
    );
  }
  return (
    <div className="overflow-auto p-5 text-sm">
      <Markdown>
        {extension === "md" || extension === "mdx"
          ? text
          : `\`\`\`\`\`\`\`\`${extension || "text"}\n${text}\n\`\`\`\`\`\`\`\``}
      </Markdown>
      {cut}
    </div>
  );
}

function ImagePreview({ file }: { file: Shown }) {
  const [actual, setActual] = useState(false);
  return (
    <button
      type="button"
      aria-label={actual ? "Fit to window" : "Show at full size"}
      onClick={() => setActual(!actual)}
      className={cn(
        "flex min-h-0 overflow-auto outline-none",
        actual
          ? "cursor-zoom-out"
          : "cursor-zoom-in items-center justify-center",
      )}
    >
      <img
        src={file.url}
        alt={file.name}
        className={
          actual
            ? "m-auto max-w-none"
            : "max-h-[76vh] max-w-full object-contain"
        }
      />
    </button>
  );
}

function PreviewBody({ file }: { file: Shown }) {
  switch (file.kind) {
    case "image":
      return <ImagePreview file={file} />;
    case "video":
      return (
        <div className="p-3">
          <VideoPlayer src={file.url} label={file.name} autoPlay />
        </div>
      );
    case "audio":
      return (
        <audio
          src={file.url}
          controls
          autoPlay
          className="m-6 w-[min(32rem,80vw)]"
        />
      );
    case "pdf":
      return (
        <iframe
          src={file.url}
          title={file.name}
          className="h-[78vh] w-full bg-white"
        />
      );
    case "text":
      return <TextPreview file={file} />;
    case "file":
      return (
        <p className="p-8 text-center text-sm text-muted-foreground">
          There is no preview for this kind of file. The agent still gets it.
        </p>
      );
  }
}

/** Opens any attachment large. Arrow keys move through the ones sent with it. */
function PreviewDialog({
  files,
  index,
  onMove,
}: {
  files: Shown[];
  index: number | null;
  onMove: (index: number | null) => void;
}) {
  const file = index === null ? undefined : files[index];
  const step = (by: number) =>
    onMove((index! + by + files.length) % files.length);
  return (
    <Dialog
      open={file !== undefined}
      onOpenChange={(open) => !open && onMove(null)}
    >
      <DialogPopup
        showCloseButton={false}
        className="max-h-[92vh] w-fit max-w-[min(72rem,94vw)] min-w-[min(28rem,94vw)] overflow-hidden"
        onKeyDown={(event) => {
          if (
            files.length < 2 ||
            (event.target as Element).matches("input,audio")
          )
            return;
          if (event.key === "ArrowRight") step(1);
          if (event.key === "ArrowLeft") step(-1);
        }}
      >
        {file && (
          <>
            <div className="flex h-12 shrink-0 items-center gap-2 border-b ps-4 pe-2">
              <DialogTitle className="min-w-0 truncate text-sm font-medium">
                {file.name}
              </DialogTitle>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatSize(file.size)}
              </span>
              <span className="flex-1" />
              {files.length > 1 && (
                <>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {index! + 1} of {files.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Previous file"
                    onClick={() => step(-1)}
                  >
                    <ChevronLeftIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Next file"
                    onClick={() => step(1)}
                  >
                    <ChevronRightIcon />
                  </Button>
                </>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Download"
                render={<a href={file.url} download={file.name} />}
              >
                <DownloadIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Close"
                onClick={() => onMove(null)}
              >
                <XIcon />
              </Button>
            </div>
            <PreviewBody key={file.key} file={file} />
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function FileMark({ file }: { file: Shown }) {
  const Icon =
    file.kind === "audio"
      ? MusicIcon
      : file.kind === "file"
        ? FileIcon
        : FileTextIcon;
  const extension = extensionOf(file.name).slice(0, 4);
  return (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-md text-3xs font-bold uppercase",
        file.kind === "pdf"
          ? "bg-error-surface text-error-foreground"
          : "bg-foreground/8 text-secondary-label",
      )}
    >
      {extension || <Icon className="size-4" />}
    </span>
  );
}

function FileCard({ file, onOpen }: { file: Shown; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-16 w-56 cursor-pointer items-center gap-2.5 rounded-lg border bg-card px-3 text-start transition-colors hover:bg-accent"
    >
      <FileMark file={file} />
      <span className="min-w-0">
        <span className="block truncate text-sm">{file.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {file.excerpt?.trim().split("\n")[0] || formatSize(file.size)}
        </span>
      </span>
    </button>
  );
}

/** Files waiting in the composer. */
export function AttachmentTray({
  files,
  waiting,
  onRemove,
}: {
  files: Shown[];
  /** Files that are still on their way to the server. */
  waiting: string[];
  onRemove: (file: Shown) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  if (files.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 px-3 pt-3">
      {files.map((file, index) => (
        <div
          key={file.key}
          aria-busy={waiting.includes(file.key)}
          className="group/attachment relative transition-opacity aria-busy:opacity-50"
        >
          {file.kind === "image" || file.kind === "video" ? (
            <button
              type="button"
              aria-label={`Preview ${file.name}`}
              onClick={() => setOpen(index)}
              className="relative block size-16 cursor-pointer overflow-hidden rounded-lg border bg-black"
            >
              {file.kind === "image" ? (
                <img src={file.url} alt="" className="size-full object-cover" />
              ) : (
                <>
                  <video
                    src={`${file.url}#t=0.1`}
                    muted
                    preload="metadata"
                    className="size-full object-cover"
                  />
                  <PlayIcon className="absolute inset-0 m-auto size-5 fill-white text-white drop-shadow" />
                </>
              )}
            </button>
          ) : (
            <FileCard file={file} onOpen={() => setOpen(index)} />
          )}
          <Button
            variant="media-close"
            size="icon-xs-pill"
            aria-label={`Remove ${file.name}`}
            className="absolute -end-1.5 -top-1.5"
            onClick={() => onRemove(file)}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      <PreviewDialog files={files} index={open} onMove={setOpen} />
    </div>
  );
}

/** Files in a sent message, large enough to read in place. */
export function AttachmentGallery({ files }: { files: Shown[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const pictures = files.filter((file) => file.kind === "image").length;
  return (
    <div className="flex max-w-[80%] flex-wrap justify-end gap-2">
      {files.map((file, index) =>
        file.kind === "image" ? (
          <button
            key={file.key}
            type="button"
            aria-label={`Open ${file.name}`}
            onClick={() => setOpen(index)}
            className="cursor-zoom-in overflow-hidden rounded-xl border"
          >
            <img
              src={file.url}
              alt={file.name}
              className={
                pictures > 1
                  ? "size-40 object-cover"
                  : "max-h-80 max-w-full object-contain"
              }
            />
          </button>
        ) : file.kind === "video" ? (
          <div key={file.key} className="w-96 max-w-full">
            <VideoPlayer src={file.url} label={file.name} />
          </div>
        ) : file.kind === "audio" ? (
          <audio
            key={file.key}
            src={file.url}
            controls
            aria-label={file.name}
          />
        ) : (
          <FileCard key={file.key} file={file} onOpen={() => setOpen(index)} />
        ),
      )}
      <PreviewDialog files={files} index={open} onMove={setOpen} />
    </div>
  );
}
