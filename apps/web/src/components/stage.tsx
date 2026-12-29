import { type LiveWindow, turnOf } from "@chat-studio/contracts";
import {
  AppWindowIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HandIcon,
  PanelRightCloseIcon,
  RadioIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { Fragment } from "react";
import { Group, Panel } from "react-resizable-panels";

import { cn } from "~/lib/utils";
import { fileUrl } from "~/session/api";
import {
  backToLive,
  momentsOf,
  moveReview,
  reviewMoment,
  toggleControl,
  useOpen,
} from "~/session/studio";
import { updateLook, updateSettings, useSetting } from "~/settings";
import { updateUi } from "~/ui";

import { LookMenu } from "./look-menu";
import { Divider } from "./panels";
import { Tip } from "./tip";
import { Button } from "./ui/button";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { WindowView } from "./window-view";

function AppWindow({
  window,
  marked,
  driving,
}: {
  window: LiveWindow;
  marked: boolean;
  driving: boolean;
}) {
  return (
    <section
      aria-label={`${window.title} window`}
      className={cn(
        "flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card transition-[border-color]",
        marked && "border-foreground/30",
        driving && "border-primary",
      )}
    >
      <header className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-xs">
        <AppWindowIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 truncate font-medium">{window.title}</span>
        <span className="min-w-0 truncate text-muted-foreground">
          {window.opener ? `opened by ${window.opener}` : window.url}
        </span>
      </header>
      <WindowView window={window} driving={driving} />
    </section>
  );
}

function Windows({ driving }: { driving: boolean }) {
  const windows = useOpen((value) => value.windows);
  const which = useSetting("windows");
  const shown =
    which === "follow" && !driving
      ? windows.filter((window) => window.active)
      : windows;
  const render = (window: LiveWindow) => (
    <AppWindow
      window={window}
      marked={windows.length > 1 && window.active}
      driving={driving}
    />
  );
  if (shown.length < 2) return shown[0] ? render(shown[0]) : null;
  return (
    <Group
      orientation="vertical"
      key={shown.map(({ id }) => id).join()}
      className="h-full"
    >
      {shown.map((window, index) => (
        <Fragment key={window.id}>
          {index > 0 && <Divider direction="row" />}
          <Panel
            id={window.id}
            minSize="15%"
            className={cn(
              index > 0 && "pt-2",
              index < shown.length - 1 && "pb-2",
            )}
          >
            {render(window)}
          </Panel>
        </Fragment>
      ))}
    </Group>
  );
}

/** Every moment so far. The current one is live; any earlier one can be looked at again. */
function Moments() {
  const chat = useOpen((value) => value.chat);
  const review = useOpen((value) => value.review);
  const moments = momentsOf(chat);
  if (moments.length === 0) return null;
  const at = review
    ? moments.findIndex(({ id }) => id === review)
    : moments.length - 1;
  // Hundreds of moments would be too thin to click, so the newest ones are shown.
  const first = Math.max(0, Math.min(at - 30, moments.length - 60));
  return (
    <div className="flex h-11 shrink-0 items-center gap-1.5 px-3">
      <Tip label="Previous step" hotkey="step.previous">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label="Previous step"
          onClick={() => moveReview(-1)}
        >
          <ChevronLeftIcon />
        </Button>
      </Tip>
      <div className="flex min-w-0 flex-1 gap-1">
        {moments.slice(first, first + 60).map((moment, offset) => {
          const index = first + offset;
          return (
            <button
              key={moment.id}
              type="button"
              title={moment.label}
              aria-label={`${moment.label}${index === at ? ", shown now" : ""}`}
              onClick={() => reviewMoment(moment.id)}
              className="group/moment flex h-6 min-w-0 flex-1 cursor-pointer items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                className={cn(
                  "h-1 w-full rounded-full transition-[height,background-color] group-hover/moment:h-2",
                  moment.ok === false ? "bg-error/70" : "bg-foreground/35",
                  index === at && "h-2 bg-primary",
                )}
              />
            </button>
          );
        })}
      </div>
      <Tip label="Next step" hotkey="step.next">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label="Next step"
          disabled={!review}
          onClick={() => moveReview(1)}
        >
          <ChevronRightIcon />
        </Button>
      </Tip>
    </div>
  );
}

function PastMoment({ chat, action }: { chat: string; action: string }) {
  return (
    <div className="flex h-full items-center justify-center overflow-hidden rounded-xl border bg-card">
      <img
        src={fileUrl.moment(chat, action)}
        alt="The window at that moment"
        className="max-h-full max-w-full object-contain"
      />
    </div>
  );
}

const STATE = {
  working: "Live",
  paused: "Paused",
  driving: "You have control",
  question: "Waiting for you",
  yours: "Finished",
};

export function Stage() {
  const id = useOpen((value) => value.id);
  const review = useOpen((value) => value.review);
  const turn = useOpen(({ chat }) => (chat ? turnOf(chat) : "yours"));
  const label = useOpen(({ chat, review }) => {
    if (!review || !chat) return "";
    for (const item of chat.items.toReversed())
      if (item.kind === "work")
        for (const step of item.steps)
          for (const entry of step.entries)
            if (entry.kind === "action" && entry.id === review)
              return entry.label;
    return "";
  });
  const count = useOpen((value) => value.windows.length);
  /** The windows close some time after the work. Their last picture stays. */
  const lastSeen = useOpen(({ chat }) =>
    chat && turnOf(chat) === "yours" ? momentsOf(chat).at(-1)?.id : undefined,
  );
  const which = useSetting("windows");
  const { soundOn } = useSetting("look");
  const driving = turn === "driving";
  const canDrive = turn !== "yours" && count > 0;
  return (
    <aside
      aria-label="Windows"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      <header className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 px-3">
        <div className="min-w-0 flex-1 truncate ps-1 text-sm">
          <span className="font-medium">
            {review ? "Looking back" : STATE[turn]}
          </span>
          {review && (
            <span className="ms-2 text-muted-foreground">{label}</span>
          )}
        </div>
        {count > 1 && !review && (
          <ToggleGroup
            aria-label="Which windows to show"
            value={[which]}
            onValueChange={([value]) =>
              value && updateSettings({ windows: value as "all" | "follow" })
            }
          >
            <ToggleGroupItem value="all">
              {count === 2 ? "Both" : "All"}
            </ToggleGroupItem>
            <ToggleGroupItem value="follow">Active</ToggleGroupItem>
          </ToggleGroup>
        )}
        <LookMenu />
        <Tip
          label={soundOn ? "Click sounds are on" : "Click sounds are off"}
          hotkey="sound.toggle"
        >
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label="Click sounds"
            aria-pressed={soundOn}
            onClick={() => updateLook({ soundOn: !soundOn })}
          >
            {soundOn ? <Volume2Icon /> : <VolumeXIcon />}
          </Button>
        </Tip>
        {review ? (
          <Tip label="Go back to live" hotkey="step.live">
            <Button size="sm" onClick={backToLive}>
              <RadioIcon />
              {turn === "yours" ? "Close" : "Back to live"}
            </Button>
          </Tip>
        ) : (
          canDrive &&
          id && (
            <Tip
              label={
                driving
                  ? "The agent carries on from here"
                  : "Use the windows yourself"
              }
              hotkey="agent.control"
            >
              <Button
                variant={driving ? "default" : "outline"}
                size="sm"
                onClick={() => toggleControl(id)}
              >
                <HandIcon />
                {driving ? "Hand back" : "Take control"}
              </Button>
            </Tip>
          )
        )}
        <Tip label="Hide windows" hotkey="view.windows">
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label="Hide windows"
            onClick={() => updateUi({ windows: false })}
          >
            <PanelRightCloseIcon />
          </Button>
        </Tip>
      </header>
      <div className="min-h-0 flex-1 px-3">
        {review && id ? (
          <PastMoment chat={id} action={review} />
        ) : count > 0 ? (
          <Windows driving={driving} />
        ) : lastSeen && id ? (
          <PastMoment chat={id} action={lastSeen} />
        ) : (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed p-8 text-center text-sm text-pretty text-muted-foreground">
            {turn === "yours"
              ? "The app's windows appear here while the agent works."
              : "The app's windows appear here when the agent opens them."}
          </div>
        )}
      </div>
      <Moments />
    </aside>
  );
}
