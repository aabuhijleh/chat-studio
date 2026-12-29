import { formatSize, type OutputOf } from "@chat-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { call } from "~/session/api";
import { open, summaries } from "~/session/studio";
import { notify, updateUi, useUi } from "~/ui";

import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";

const plural = (count: number, one: string) =>
  `${count} ${count === 1 ? one : `${one}s`}`;

/**
 * Asks once, and says exactly what goes.
 *
 *   closed ──ask──▶ asking ──Delete──▶ deleting ──done──▶ closed
 *                     ▲                   │ failed
 *                     └───────────────────┘
 */
export function DeleteDialog() {
  const { deleting: chat } = useUi();
  const navigate = useNavigate();
  const [size, setSize] = useState<{
    chat: string;
    value: OutputOf<"chats.size">;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  // The words stay while the dialog fades out.
  const [last, setLast] = useState<{ id: string; title: string } | null>(null);
  if (chat && chat !== last?.id)
    setLast({ id: chat, title: summaries.get(chat)?.title ?? "this chat" });

  useEffect(() => {
    if (!chat) return;
    let current = true;
    call("chats.size", { chat }).then(
      (value) => current && setSize({ chat, value }),
      () => current && updateUi({ deleting: null }),
    );
    return () => {
      current = false;
    };
  }, [chat]);

  const known = size && size.chat === last?.id ? size.value : null;
  const remove = async () => {
    if (!chat || busy) return;
    setBusy(true);
    try {
      const { bytes } = await call("chats.delete", { chat });
      if (open.get().id === chat) void navigate({ to: "/new" });
      updateUi({ deleting: null });
      notify(`Deleted. ${formatSize(bytes)} is free again.`);
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={chat !== null}
      onOpenChange={(next) => !next && !busy && updateUi({ deleting: null })}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>Delete “{last?.title}”?</DialogTitle>
          <DialogDescription>
            {known?.working && "The agent is working. It will be stopped. "}
            This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <dl className="mx-6 mb-2 grid grid-cols-[1fr_auto] gap-y-1.5 rounded-xl border px-4 py-3 text-sm tabular-nums">
          <dt>
            {known ? plural(known.videos, "video") : "Videos"}
            {known && known.versions > known.videos && (
              <span className="text-muted-foreground">
                {" "}
                in {known.versions} versions
              </span>
            )}
          </dt>
          <dd className="text-muted-foreground">
            {known ? formatSize(known.videoBytes) : "…"}
          </dd>
          <dt>Raw footage</dt>
          <dd className="text-muted-foreground">
            {known ? formatSize(known.footageBytes) : "…"}
          </dd>
          <dt>Messages, files and pictures</dt>
          <dd className="text-muted-foreground">
            {known
              ? formatSize(known.bytes - known.videoBytes - known.footageBytes)
              : "…"}
          </dd>
          <dt className="mt-1 border-t pt-2 font-medium">Disk space</dt>
          <dd className="mt-1 border-t pt-2 text-end font-medium">
            {known ? formatSize(known.bytes) : "…"}
          </dd>
        </dl>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => updateUi({ deleting: null })}
          >
            Keep it
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy ? "Deleting…" : "Delete"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
