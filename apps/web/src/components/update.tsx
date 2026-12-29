import {
  ago,
  CHANGE_KINDS,
  type ChangeKind,
  type Release,
  type UpdateStatus,
} from "@chat-studio/contracts";
import { ArrowUpIcon, ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { newer } from "~/session/studio";
import { updateSettings, useSetting } from "~/settings";

import { CommandLine } from "./agent-state";
import { Tip } from "./tip";
import { Button } from "./ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "./ui/popover";
import { ScrollArea } from "./ui/scroll-area";
import { useHalfMinute } from "./use-now";

type Available = NonNullable<UpdateStatus["available"]>;

export const longAgo = (then: number, now: number) => {
  const text = ago(then, now);
  return text === "now" ? "just now" : `${text} ago`;
};

function Outside({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
      <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
    </a>
  );
}

const versionLine = ({ version, publishedAt }: Release, now: number) =>
  publishedAt === null ? version : `${version} · ${longAgo(publishedAt, now)}`;

/** What is new in each version, as plain text: the words come from the internet. */
export function ReleaseNotes({
  available: { releases, more },
  releasesUrl,
}: {
  available: Available;
  releasesUrl: string;
}) {
  const now = useHalfMinute();
  return (
    <div className="flex flex-col gap-5">
      {releases.map((release) => {
        const { version, url, changes, total } = release;
        const hidden = total - changes.length;
        return (
          <section key={version} aria-label={`Version ${version}`}>
            {releases.length > 1 && (
              <h3 className="mb-2 text-xs font-semibold break-words">
                {versionLine(release, now)}
              </h3>
            )}
            {[...Map.groupBy(changes, ({ kind }) => kind)].map(
              ([kind, items]: [ChangeKind, typeof changes]) => (
                <div key={kind} className="mb-2.5">
                  <h4
                    className={cn(
                      "mb-1 text-xs font-medium text-muted-foreground",
                      kind === "breaking" && "text-warning-foreground",
                    )}
                  >
                    {CHANGE_KINDS[kind]}
                  </h4>
                  <ul className="list-disc space-y-1 ps-4 text-sm leading-5 marker:text-muted-foreground">
                    {items.map(({ text }) => (
                      <li key={text} dir="auto" className="wrap-anywhere">
                        {text}
                      </li>
                    ))}
                  </ul>
                </div>
              ),
            )}
            <Outside href={url}>
              {total === 0
                ? "See what is new on GitHub"
                : hidden > 0
                  ? `${hidden} more ${hidden === 1 ? "change" : "changes"} on GitHub`
                  : "View on GitHub"}
            </Outside>
          </section>
        );
      })}
      {more && (
        <p>
          <Outside href={releasesUrl}>Older versions on GitHub</Outside>
        </p>
      )}
    </div>
  );
}

const howTo = (installed: boolean) =>
  installed
    ? "It is installed. To restart with it, run this in a terminal:"
    : "To update, run this in a terminal:";

export function UpdateCommand({
  available: { installed, command },
}: {
  available: Available;
}) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{howTo(installed)}</p>
      <CommandLine>{command}</CommandLine>
    </div>
  );
}

/** In the sidebar, and only while there is a version you have not put off. */
export function UpdateButton() {
  const status = newer.use();
  const wanted = useSetting("checkUpdates");
  const putOff = useSetting("laterUpdate");
  const now = useHalfMinute();
  const [open, setOpen] = useState(false);
  const command = useRef<HTMLElement>(null);
  const available = status?.available;
  if (!available || !wanted || available.version === putOff) return null;
  const title = available.installed ? "Restart to update" : "Update available";
  return (
    // On a narrow screen a click in the sidebar closes it, and this would close with it.
    <span className="flex" onClick={(event) => event.stopPropagation()}>
      <Popover open={open} onOpenChange={setOpen}>
        <Tip label={`${title}: ${available.version}`} side="top">
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm-pill"
                aria-label={`${title}: ${available.version}`}
                className="bg-sidebar-control-surface text-update-foreground [--control-icon-color:currentColor] [:hover,[data-pressed]]:bg-sidebar-row-hover"
              />
            }
          >
            <ArrowUpIcon />
          </PopoverTrigger>
        </Tip>
        <PopoverPopup
          aria-label={title}
          side="top"
          align="end"
          sideOffset={8}
          // Not the list, which would get a ring, and not “Later”, which a second Enter would press.
          initialFocus={() => command.current?.querySelector("button")}
          className="flex w-96 flex-col"
        >
          <header className="shrink-0 px-4 pt-3.5 pb-3">
            <h2 className="text-sm font-medium">{title}</h2>
            <p className="mt-0.5 text-xs wrap-anywhere text-muted-foreground">
              {versionLine(available.releases[0]!, now)}. You have{" "}
              {status.version}.
            </p>
          </header>
          <ScrollArea
            scrollFade
            role="region"
            aria-label="What is new"
            className="flex max-h-80 min-h-12 flex-col rounded-none border-y"
          >
            <div className="px-4 py-3">
              <ReleaseNotes
                available={available}
                releasesUrl={status.releasesUrl}
              />
            </div>
          </ScrollArea>
          <footer ref={command} className="shrink-0 px-4 py-3">
            <UpdateCommand available={available} />
            <div className="mt-3 flex justify-end">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  updateSettings({ laterUpdate: available.version });
                }}
              >
                Later
              </Button>
            </div>
          </footer>
        </PopoverPopup>
      </Popover>
    </span>
  );
}
