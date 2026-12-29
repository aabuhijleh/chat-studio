import {
  ArrowUpIcon,
  AtSignIcon,
  CameraIcon,
  CircleStopIcon,
  CornerDownRightIcon,
  ListPlusIcon,
  PaperclipIcon,
  PlusIcon,
  ScreenShareIcon,
  XIcon,
} from "lucide-react";
import {
  type DragEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { type Recording, recordScreen, takeScreenshot } from "~/lib/screen";
import { cn } from "~/lib/utils";
import { filesFromPaste, shownLocal } from "~/session/attachments";
import { attach, detach, editDraft, useDraft } from "~/session/studio";
import { useSetting } from "~/settings";
import { notify } from "~/ui";

import { AttachmentTray } from "./attachments";
import { MentionMenu, useMention } from "./mention-menu";
import { Tip } from "./tip";
import { Button } from "./ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";

const INPUT = "composer-input";
const FILES = "composer-files";

export const focusComposer = () => document.getElementById(INPUT)?.focus();
export const chooseFiles = () => document.getElementById(FILES)?.click();

/** Lets a whole pane take dropped files. */
export function useFileDrop(draftId: string) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const hasFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes("Files");
  return {
    over,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        if (!hasFiles(event)) return;
        depth.current++;
        setOver(true);
      },
      onDragOver: (event: DragEvent) =>
        hasFiles(event) && event.preventDefault(),
      onDragLeave: (event: DragEvent) => {
        if (hasFiles(event) && --depth.current <= 0) setOver(false);
      },
      onDrop: (event: DragEvent) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        depth.current = 0;
        setOver(false);
        void attach(draftId, [...event.dataTransfer.files]).then(focusComposer);
      },
    },
  };
}

export function DropOverlay() {
  return (
    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-background/85 text-sm font-medium">
      Drop files to add them to your message
    </div>
  );
}

function AttachMenu({
  draftId,
  onMention,
}: {
  draftId: string;
  onMention: () => void;
}) {
  const [recording, setRecording] = useState<Recording | null>(null);
  const capture = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      // Closing the browser's own picker is a choice, not a failure.
      if (!(
        error instanceof DOMException && error.name === "NotAllowedError"
      )) {
        notify(
          "The screen could not be captured. Try again, or upload a file.",
        );
      }
    }
    focusComposer();
  };
  if (recording) {
    return (
      <Button variant="destructive-outline" size="sm" onClick={recording.stop}>
        <CircleStopIcon />
        Stop recording
      </Button>
    );
  }
  return (
    <Menu>
      <Tip label="Add files or your screen" hotkey="composer.attach">
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="Add files or your screen"
            />
          }
        >
          <PlusIcon />
        </MenuTrigger>
      </Tip>
      <MenuPopup align="start" side="top">
        <MenuItem onClick={chooseFiles}>
          <PaperclipIcon />
          Upload files
        </MenuItem>
        <MenuItem onClick={onMention}>
          <AtSignIcon />
          Mention a file or folder
        </MenuItem>
        <MenuItem
          onClick={() =>
            void capture(async () => attach(draftId, [await takeScreenshot()]))
          }
        >
          <CameraIcon />
          Take a screenshot
        </MenuItem>
        <MenuItem
          onClick={() =>
            void capture(async () => {
              const started = await recordScreen();
              setRecording(started);
              const file = await started.file;
              setRecording(null);
              await attach(draftId, [file]);
            })
          }
        >
          <ScreenShareIcon />
          Record your screen
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** Enter sends, Shift+Enter adds a line, and Mod+Enter does the other follow-up. */
export function Composer({
  draftId,
  placeholder,
  working = false,
  banner,
  extra,
  onSend,
}: {
  draftId: string;
  placeholder: string;
  /** The agent is mid-work, so a message can steer it now or wait its turn. */
  working?: boolean;
  banner?: ReactNode;
  extra?: ReactNode;
  onSend: (how?: "steer" | "queue") => void;
}) {
  const draft = useDraft(draftId);
  const followUp = useSetting("followUp");
  const pasteInline = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const mention = useMention(input, draft.text, (text) =>
    editDraft(draftId, { text }),
  );
  const uploading = draft.files.some(({ saved }) => saved === null);
  const empty = uploading || (!draft.text.trim() && draft.files.length === 0);
  const other = followUp === "steer" ? "queue" : "steer";

  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) input.current?.focus();
  }, [draftId]);

  return (
    <div className="mx-auto w-full max-w-(--chat-content-max-width)">
      {banner}
      <div className="relative rounded-2xl border border-foreground/10 bg-card shadow-composer transition-colors focus-within:border-foreground/20 dark:shadow-composer-dark">
        <MentionMenu mention={mention} />
        <AttachmentTray
          files={draft.files.map(shownLocal)}
          waiting={draft.files.flatMap(({ key, saved }) =>
            saved ? [] : [key],
          )}
          onRemove={({ key }) => {
            const file = draft.files.find((each) => each.key === key);
            if (file) detach(draftId, file);
          }}
        />
        {draft.about && (
          <div className="px-3 pt-3">
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-primary/16 py-1 ps-2 pe-1 text-xs font-medium">
              <CornerDownRightIcon className="size-3.5 shrink-0" />
              <span className="truncate">{draft.about.label}</span>
              <Button
                variant="ghost-muted"
                size="icon-tiny"
                aria-label="Stop pointing at this"
                onClick={() => editDraft(draftId, { about: undefined })}
              >
                <XIcon />
              </Button>
            </span>
          </div>
        )}
        <textarea
          ref={input}
          id={INPUT}
          aria-label="Message"
          {...mention.inputProps}
          dir="auto"
          rows={1}
          value={draft.text}
          placeholder={placeholder}
          className="field-sizing-content block max-h-[40vh] min-h-13 w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-base leading-relaxed outline-none placeholder:text-placeholder sm:text-[0.9375rem]"
          onChange={(event) => editDraft(draftId, { text: event.target.value })}
          onKeyDown={(event) => {
            if (mention.onKeyDown(event)) return;
            pasteInline.current =
              event.shiftKey && event.key.toLowerCase() === "v";
            // Out of the box, one letter is a shortcut again.
            if (event.key === "Escape") return event.currentTarget.blur();
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing
            )
              return;
            event.preventDefault();
            if (!empty)
              onSend(event.metaKey || event.ctrlKey ? other : followUp);
          }}
          onPaste={(event) => {
            const files = filesFromPaste(
              event.clipboardData,
              pasteInline.current,
            );
            if (files.length === 0) return;
            event.preventDefault();
            void attach(draftId, files);
          }}
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          <AttachMenu draftId={draftId} onMention={mention.start} />
          <input
            id={FILES}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              void attach(draftId, [...(event.target.files ?? [])]).then(
                focusComposer,
              );
              event.target.value = "";
            }}
          />
          {extra}
          <span className="flex-1" />
          {working && !empty && (
            <Button variant="ghost" size="sm" onClick={() => onSend(other)}>
              {other === "queue" ? <ListPlusIcon /> : <CornerDownRightIcon />}
              {other === "queue" ? "Send after this" : "Send now"}
            </Button>
          )}
          <button
            type="button"
            aria-label={
              working
                ? followUp === "steer"
                  ? "Send now"
                  : "Send after this"
                : "Send"
            }
            disabled={empty}
            onClick={() => onSend(followUp)}
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full bg-message-action text-message-action-foreground outline-none transition-[scale,background-color] enabled:cursor-pointer enabled:inset-shadow-control-highlight enabled:hover:scale-105 enabled:hover:bg-message-action-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              "disabled:bg-foreground/12 disabled:text-muted-foreground",
            )}
          >
            <ArrowUpIcon className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
