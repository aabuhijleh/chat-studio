import {
  type ChatState,
  type ChatSummary,
  describeTurn,
  type TurnView,
} from "@chat-studio/contracts";
import {
  EllipsisIcon,
  FolderIcon,
  FolderOpenIcon,
  PanelRightOpenIcon,
  PauseIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import {
  agents,
  chooseAgent,
  doInChat,
  isBusy,
  renameChat,
  reveal,
  sendDraft,
  toggleControl,
  togglePause,
  togglePin,
} from "~/session/studio";
import { updateUi, useUi } from "~/ui";

import { AgentPicker } from "./agent-picker";
import { NoAgentBar } from "./agent-state";
import { Composer, DropOverlay, useFileDrop } from "./composer";
import { MiniPreview } from "./mini-preview";
import { SidebarToggle } from "./sidebar";
import { Timeline } from "./timeline";
import { Tip } from "./tip";
import { TurnDot } from "./turn-dot";
import { Button } from "./ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "./ui/menu";
import { ChatWorktree } from "./worktree-picker";

/** The project a chat is about, by its folder name. The full path is in the tooltip. */
function ProjectName({ chat, busy }: { chat: ChatSummary; busy: boolean }) {
  const { place } = chat;
  if (!place)
    return <span className="text-xs text-muted-foreground">No project</span>;
  return (
    <span className="flex min-w-0 items-center gap-0.5">
      <Tip label={place.worktree} side="bottom">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <FolderIcon className="size-3.5 shrink-0" />
          <span className="truncate">{place.name}</span>
        </span>
      </Tip>
      <ChatWorktree chat={chat.id} place={place} busy={busy} />
    </span>
  );
}

function Title({ chat }: { chat: ChatSummary }) {
  const editing = useUi().renaming === chat.id;
  const setEditing = (on: boolean) =>
    updateUi({ renaming: on ? chat.id : null });
  if (!editing)
    return (
      <h1
        className="min-w-0 truncate ps-1 text-sm font-medium"
        onDoubleClick={() => setEditing(true)}
      >
        {chat.title}
      </h1>
    );
  const save = (title: string) => {
    setEditing(false);
    if (title.trim() && title !== chat.title) renameChat(chat.id, title);
  };
  return (
    <input
      autoFocus
      aria-label="Name of this chat"
      defaultValue={chat.title}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => save(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") save(event.currentTarget.value);
        if (event.key === "Escape") setEditing(false);
      }}
      className="field-sizing-content max-w-[50%] min-w-24 rounded-md border bg-transparent px-1.5 py-0.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
}

function ChatMenu({ chat }: { chat: ChatSummary }) {
  return (
    <Menu>
      <Tip label="More" side="bottom">
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="More for this chat"
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
      </Tip>
      <MenuPopup align="end">
        <MenuItem onClick={() => updateUi({ renaming: chat.id })}>
          <PencilIcon />
          Rename
        </MenuItem>
        <MenuItem onClick={() => togglePin(chat.id)}>
          {chat.pinned ? <PinOffIcon /> : <PinIcon />}
          {chat.pinned ? "Unpin" : "Pin"}
        </MenuItem>
        <MenuItem onClick={() => reveal("storage")}>
          <FolderOpenIcon />
          Open the videos folder
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          variant="destructive"
          onClick={() => updateUi({ deleting: chat.id })}
        >
          <Trash2Icon />
          Delete…
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** Says whose turn it is, right where you type. */
function TurnBar({ chat, view }: { chat: ChatSummary; view: TurnView }) {
  const { turn, id } = chat;
  return (
    <div
      role="status"
      className="mx-4 -mb-3 flex min-h-13 items-center gap-2.5 rounded-t-xl border border-b-0 bg-muted px-3 pt-1.5 pb-4 text-sm"
    >
      <TurnDot tone={view.tone === "quiet" ? "ready" : view.tone} />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">{view.title}</span>
        <span className="ms-2 text-muted-foreground">{view.detail}</span>
      </span>
      {(turn === "working" || turn === "paused") && (
        <Tip
          label={turn === "working" ? "Pause the agent" : "Let it carry on"}
          hotkey="agent.pause"
        >
          <Button variant="outline" size="xs" onClick={() => togglePause(id)}>
            {turn === "working" ? <PauseIcon /> : <PlayIcon />}
            {turn === "working" ? "Pause" : "Resume"}
          </Button>
        </Tip>
      )}
      {turn === "driving" && (
        <Tip label="The agent carries on from here" hotkey="agent.control">
          <Button size="xs" onClick={() => toggleControl(id)}>
            Hand back
          </Button>
        </Tip>
      )}
      {turn !== "yours" && (
        <Tip label="Stop the agent" hotkey="agent.stop">
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label="Stop the agent"
            onClick={() => doInChat(id, "stop")}
          >
            <SquareIcon className="fill-current" />
          </Button>
        </Tip>
      )}
      {turn === "yours" && chat.queued > 0 && (
        <Button
          variant="outline"
          size="xs"
          onClick={() => doInChat(id, "sendQueued")}
        >
          Send what waits
        </Button>
      )}
    </div>
  );
}

export function ChatView({
  chat,
  summary,
}: {
  chat: ChatState;
  summary: ChatSummary;
}) {
  const { windows } = useUi();
  const drop = useFileDrop(chat.id);
  const busy = isBusy(chat);
  const view = describeTurn(summary);
  const own = agents.use()?.find(({ id }) => id === chat.agent.provider);
  return (
    <main className="relative flex h-full min-w-0 flex-col" {...drop.handlers}>
      <header className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 px-3">
        <SidebarToggle />
        <Title key={chat.id} chat={summary} />
        <span className="min-w-0 flex-1">
          <ProjectName chat={summary} busy={busy} />
        </span>
        <ChatMenu chat={summary} />
        {!windows && (
          <Tip label="Show windows" hotkey="view.windows">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="Show windows"
              onClick={() => updateUi({ windows: true })}
            >
              <PanelRightOpenIcon />
            </Button>
          </Tip>
        )}
      </header>
      <div className={cn("relative flex min-h-0 flex-1 flex-col")}>
        <Timeline key={chat.id} chat={chat} />
        <MiniPreview />
      </div>
      <div className="px-4 pb-4">
        <Composer
          draftId={chat.id}
          placeholder={view.placeholder}
          working={busy}
          banner={
            own && own.state !== "ready" && !busy ? (
              <NoAgentBar agent={own} />
            ) : (
              <TurnBar chat={summary} view={view} />
            )
          }
          extra={
            <AgentPicker
              value={chat.agent}
              locked={busy}
              onChange={(agent) => chooseAgent(chat.id, agent)}
            />
          }
          onSend={(how) => void sendDraft(chat.id, how)}
        />
      </div>
      {drop.over && <DropOverlay />}
    </main>
  );
}
