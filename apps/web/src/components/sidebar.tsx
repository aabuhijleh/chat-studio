import {
  type ChatGroup,
  describeTurn,
  type GroupBy,
} from "@chat-studio/contracts";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDownIcon,
  FolderIcon,
  ListFilterIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
} from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { cn } from "~/lib/utils";
import { draftIn, summaries, useGroups } from "~/session/studio";
import { updateSettings, useSetting } from "~/settings";
import { updateUi, useUi } from "~/ui";

import { ChatRow, rowHeight } from "./chat-row";
import { Keys, Tip } from "./tip";
import { TurnDot } from "./turn-dot";
import { UpdateButton } from "./update";
import { Button } from "./ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "./ui/menu";
import { useHalfMinute } from "./use-now";

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 128 128" className={className} aria-hidden="true">
      <rect
        width="128"
        height="128"
        rx="10"
        className="fill-black dark:fill-white/10"
      />
      <path
        className="fill-white"
        d="M14 54H114V98H56L34 118V98H14ZM14 18H34L22 44H14ZM46 18H70L58 44H34ZM82 18H106L94 44H70ZM114 27V44H106Z"
      />
    </svg>
  );
}

/** Shown in a page header only while the sidebar is closed. */
export function SidebarToggle() {
  const { sidebar } = useUi();
  if (sidebar) return null;
  return (
    <Tip label="Show chats" hotkey="view.sidebar">
      <Button
        variant="ghost-muted"
        size="icon-sm"
        aria-label="Show chats"
        onClick={() => updateUi({ sidebar: true })}
      >
        <PanelLeftIcon />
      </Button>
    </Tip>
  );
}

export const sidebarRow = (active: boolean, className?: string) =>
  cn(
    "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-2.5 text-start text-sm font-medium text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&>svg]:size-4 [&>svg]:shrink-0",
    active && "bg-sidebar-row-active text-sidebar-foreground",
    className,
  );

export function SidebarFrame({
  children,
  footer,
  scroller,
}: {
  children: ReactNode;
  footer?: ReactNode;
  scroller?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <nav
      data-app-sidebar
      className="flex h-full min-w-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 ps-4 pe-2">
        <Logo className="size-6" />
        <span className="flex-1 truncate text-sm font-semibold">
          Chat Studio
        </span>
        <Tip label="Hide chats" hotkey="view.sidebar">
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label="Hide chats"
            onClick={() => updateUi({ sidebar: false })}
          >
            <PanelLeftIcon />
          </Button>
        </Tip>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {children}
      </div>
      {footer && (
        <div className="shrink-0 border-t border-sidebar-border p-2">
          {footer}
        </div>
      )}
    </nav>
  );
}

const GROUPINGS: Record<GroupBy, string> = {
  turn: "Whose turn it is",
  project: "Project",
};

function GroupMenu({ by }: { by: GroupBy }) {
  return (
    <Menu>
      <Tip label="Group chats">
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Group chats"
            />
          }
        >
          <ListFilterIcon />
        </MenuTrigger>
      </Tip>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>Group chats by</MenuGroupLabel>
          <MenuRadioGroup
            value={by}
            onValueChange={(groupChats: GroupBy) =>
              updateSettings({ groupChats })
            }
          >
            {(Object.keys(GROUPINGS) as GroupBy[]).map((id) => (
              <MenuRadioItem key={id} value={id}>
                {GROUPINGS[id]}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

const TONES = ["needs-you", "ready", "working"] as const;

function GroupHead({
  group,
  closed,
  onToggle,
}: {
  group: ChatGroup;
  closed: boolean;
  onToggle: () => void;
}) {
  const navigate = useNavigate();
  const { path } = group;
  const urgent = useMemo(() => {
    if (!closed) return undefined;
    const tones = new Set(group.chats.map((chat) => describeTurn(chat).tone));
    return TONES.find((tone) => tones.has(tone));
  }, [group, closed]);
  return (
    <div className="group/head relative flex items-center pt-3">
      <button
        type="button"
        aria-expanded={!closed}
        onClick={onToggle}
        className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-2.5 text-start text-xs font-medium text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {path && <FolderIcon className="size-3.5 shrink-0" />}
        <span className="truncate">{group.title}</span>
        <ChevronDownIcon
          className={cn(
            "size-3 shrink-0 transition-transform",
            closed && "-rotate-90",
          )}
        />
        {urgent && <TurnDot tone={urgent} />}
        <span className="ms-auto tabular-nums">{group.chats.length}</span>
      </button>
      {path && (
        <Tip label={`New chat in ${group.title}`}>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={`New chat in ${group.title}`}
            onClick={() => {
              draftIn(path);
              void navigate({ to: "/new" });
            }}
          >
            <PlusIcon />
          </Button>
        </Tip>
      )}
    </div>
  );
}

type Row =
  | { kind: "head"; key: string; group: ChatGroup }
  | { kind: "chat"; key: string; id: string; showProject: boolean };

/** Every chat you have, with only the rows in view on the page. */
function ChatList({
  scroller,
}: {
  scroller: RefObject<HTMLDivElement | null>;
}) {
  const groups = useGroups();
  const by = useSetting("groupChats");
  const now = useHalfMinute();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(
    () =>
      groups.flatMap((group): Row[] => [
        { kind: "head", key: `head:${group.id}`, group },
        ...(closed.has(group.id)
          ? []
          : group.chats.map((chat): Row => ({
              kind: "chat",
              key: chat.id,
              id: chat.id,
              showProject: by === "turn" || group.id === "pinned",
            }))),
      ]),
    [groups, closed, by],
  );
  const list = useRef<HTMLDivElement>(null);
  const rem = useSetting("fontSize");
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => {
      const row = rows[index]!;
      if (row.kind === "head") return 2.5 * rem;
      const chat = summaries.get(row.id);
      return chat ? rowHeight(chat, row.showProject) * rem : 0;
    },
    getItemKey: (index) => rows[index]!.key,
    overscan: 8,
    scrollMargin: list.current?.offsetTop ?? 0,
  });
  useLayoutEffect(() => virtual.measure(), [virtual, rows, rem]);
  return (
    <div
      ref={list}
      role="list"
      aria-label="Chats"
      className="relative w-full"
      style={{ height: virtual.getTotalSize() }}
    >
      {virtual.getVirtualItems().map((item) => {
        const row = rows[item.index]!;
        return (
          <div
            key={item.key}
            role="listitem"
            className="absolute inset-x-0 top-0 overflow-hidden"
            style={{
              height: item.size,
              transform: `translateY(${item.start - virtual.options.scrollMargin}px)`,
            }}
          >
            {row.kind === "head" ? (
              <GroupHead
                group={row.group}
                closed={closed.has(row.group.id)}
                onToggle={() =>
                  setClosed((value) => {
                    const next = new Set(value);
                    if (!next.delete(row.group.id)) next.add(row.group.id);
                    return next;
                  })
                }
              />
            ) : (
              <ChatRow id={row.id} now={now} showProject={row.showProject} />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ChatSidebar() {
  const by = useSetting("groupChats");
  const scroller = useRef<HTMLDivElement>(null);
  const onNew = useLocation({
    select: (location) => location.pathname === "/new",
  });
  return (
    <SidebarFrame
      scroller={scroller}
      footer={
        <div className="flex items-center gap-1.5">
          <Link
            to="/settings/$page"
            params={{ page: "appearance" }}
            className={sidebarRow(false, "min-w-0 flex-1")}
          >
            <SettingsIcon />
            <span className="flex-1">Settings</span>
            <Keys id="app.settings" />
          </Link>
          <UpdateButton />
        </div>
      }
    >
      <Link to="/new" className={sidebarRow(onNew)}>
        <SquarePenIcon />
        <span className="flex-1">New chat</span>
        <Keys id="chat.new" />
      </Link>
      <button
        type="button"
        onClick={() => updateUi({ palette: "root" })}
        className={sidebarRow(false)}
      >
        <SearchIcon />
        <span className="flex-1">Search</span>
        <Keys id="palette.open" />
      </button>
      <div className="mt-4 flex items-center ps-2.5 pe-0.5">
        <h2 className="flex-1 text-sm font-medium">Chats</h2>
        <GroupMenu by={by} />
      </div>
      <ChatList scroller={scroller} />
    </SidebarFrame>
  );
}
