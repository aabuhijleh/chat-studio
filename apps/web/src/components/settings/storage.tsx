import { formatSize } from "@chat-studio/contracts";
import { FolderIcon, FolderOpenIcon } from "lucide-react";
import { useState } from "react";

import { call } from "~/session/api";
import { reveal, storage } from "~/session/studio";
import { notify } from "~/ui";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Row, Section } from "./parts";

export function StorageSettings() {
  const view = storage.use();
  const [asking, setAsking] = useState(false);
  const [to, setTo] = useState("");
  if (!view) return null;
  const { videos, footage, other, free, move } = view;
  const used = videos.bytes + footage + other;
  const parts = [
    ["Videos", videos.bytes, "bg-primary"],
    ["Raw footage", footage, "bg-warning"],
    ["Files, pictures and notes", other, "bg-foreground/35"],
  ] as const;
  const start = (bring: boolean) => {
    setAsking(false);
    call("storage.move", { to: to.trim(), bring }).then(
      () => notify("Videos are kept in the new folder now."),
      (error: Error) => notify(error.message),
    );
  };
  return (
    <>
      <Section title="Where">
        <Row
          id="folder"
          control={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => reveal("storage")}
              >
                <FolderOpenIcon />
                Open
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={move?.state === "moving"}
                onClick={() => {
                  setTo("");
                  setAsking(true);
                }}
              >
                Change…
              </Button>
            </div>
          }
        >
          <p className="mt-2 flex items-start gap-2 text-sm break-all text-muted-foreground">
            <FolderIcon className="mt-0.5 size-4 shrink-0" />
            {view.folder}
          </p>
          {move && (
            <div role="status" className="mt-3 text-sm">
              {move.state === "moving" ? (
                <>
                  Moving chat {Math.min(move.done + 1, move.total)} of{" "}
                  {move.total}
                  <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-foreground/10">
                    <span
                      className="block h-full bg-info transition-[width]"
                      style={{
                        width: `${(move.done / Math.max(1, move.total)) * 100}%`,
                      }}
                    />
                  </span>
                </>
              ) : (
                move.problem
              )}
            </div>
          )}
        </Row>
      </Section>
      <Section title="How much">
        <Row
          id="space"
          control={
            <span className="text-sm text-muted-foreground tabular-nums">
              {formatSize(used)} used, {formatSize(free)} free
            </span>
          }
        >
          <span className="mt-3 flex h-2 overflow-hidden rounded-full bg-foreground/10">
            {parts.map(([name, bytes, color]) => (
              <span
                key={name}
                className={color}
                style={{ width: `${used > 0 ? (bytes / used) * 100 : 0}%` }}
              />
            ))}
          </span>
          <dl className="mt-3 grid grid-cols-[1fr_auto] items-center gap-x-2.5 gap-y-1.5 text-sm tabular-nums">
            {parts.map(([name, bytes, color]) => (
              <div key={name} className="contents">
                <dt className="flex items-center gap-2.5">
                  <span className={`size-2 rounded-full ${color}`} />
                  {name === "Videos"
                    ? `${videos.count} ${videos.count === 1 ? "video" : "videos"}`
                    : name}
                </dt>
                <dd className="text-end text-muted-foreground">
                  {formatSize(bytes)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-pretty text-muted-foreground">
            Footage is what a video is cut from. With it, a zoom or a new
            caption needs no new recording. Deleting a chat deletes both.
          </p>
        </Row>
      </Section>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Keep videos in another folder</DialogTitle>
            <DialogDescription>
              Moving copies everything first and checks it. The old files are
              deleted only after that.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2 px-6 pb-4">
            <Input
              aria-label="New folder"
              value={to}
              placeholder="~/Movies/Chat Studio"
              className="flex-1"
              onChange={(event) => setTo(event.target.value)}
            />
            <Button
              variant="outline"
              onClick={() =>
                void call("os.chooseFolder").then(
                  ({ path }) => path && setTo(path),
                  (error: Error) => notify(error.message),
                )
              }
            >
              Choose…
            </Button>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={!to.trim()}
              onClick={() => start(false)}
            >
              Use it, move nothing
            </Button>
            <Button disabled={!to.trim()} onClick={() => start(true)}>
              Move everything
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
