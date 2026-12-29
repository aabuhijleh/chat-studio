import { Outlet, useParams, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Group, Panel, useDefaultLayout } from "react-resizable-panels";

import { useCommandHotkeys, useCommands } from "~/commands";
import type { HotkeyId } from "~/hotkeys";
import { useConnection } from "~/session/connection";
import {
  openChat,
  ready,
  showWindows,
  useOpen,
  useSummary,
} from "~/session/studio";
import { useStore } from "~/lib/store";
import { useSetting } from "~/settings";
import { updateUi, useUi } from "~/ui";

import { ChatView } from "./chat-view";
import { DeleteDialog } from "./delete-dialog";
import { useMiniPreview } from "./mini-preview";
import { Palette } from "./palette";
import { ClosablePanel, Divider } from "./panels";
import { isSettingsPage } from "./settings/catalog";
import { SettingsNav } from "./settings/view";
import { ChatSidebar } from "./sidebar";
import { Stage } from "./stage";
import { Keys } from "./tip";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";

const narrow = matchMedia("(max-width: 900px)");
const useNarrow = () =>
  useSyncExternalStore(
    (listener) => {
      narrow.addEventListener("change", listener);
      return () => narrow.removeEventListener("change", listener);
    },
    () => narrow.matches,
  );

function Shortcuts({
  commands,
}: {
  commands: { id: HotkeyId; title: string; group: string }[];
}) {
  const { shortcuts } = useUi();
  return (
    <Dialog
      open={shortcuts}
      onOpenChange={(open) => updateUi({ shortcuts: open })}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Shortcuts</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="columns-1 gap-8 sm:columns-2">
            {[...Map.groupBy(commands, ({ group }) => group)].map(
              ([title, items]) => (
                <section key={title} className="mb-5 break-inside-avoid">
                  <h3 className="mb-1.5 text-sm font-medium">{title}</h3>
                  {items.map((command) => (
                    <div
                      key={command.id}
                      className="flex min-h-7 items-center justify-between gap-3 text-sm text-muted-foreground"
                    >
                      {command.title}
                      <Keys id={command.id} />
                    </div>
                  ))}
                </section>
              ),
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function Notice() {
  const { notice } = useUi();
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4"
    >
      {notice && (
        <div className="dialog-glass rounded-xl border px-4 py-2.5 text-sm">
          {notice}
        </div>
      )}
    </div>
  );
}

/** Shown only when the server is really gone, not for the blink of a restart. */
function Offline() {
  const connection = useConnection();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (connection === "open") return setShown(false);
    const timer = setTimeout(() => setShown(true), 1200);
    return () => clearTimeout(timer);
  }, [connection]);
  if (!shown) return null;
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-4"
    >
      <div className="dialog-glass rounded-xl border px-4 py-2 text-sm">
        Chat Studio is not running. This page connects again when it starts.
      </div>
    </div>
  );
}

export function Shell() {
  const { sidebar, palette, shortcuts, deleting } = useUi();
  const page = useRouterState({
    select: ({ location }) => /^\/settings\/(\w+)/.exec(location.pathname)?.[1],
  });
  const welcome = useRouterState({
    select: ({ location }) => location.pathname === "/welcome",
  });
  const compact = useNarrow();
  const layout = useDefaultLayout({
    id: "chat-studio:shell",
    panelIds: ["sidebar", "page"],
  });
  const commands = useCommands();
  useCommandHotkeys(
    commands,
    palette !== null || shortcuts || deleting !== null,
  );
  useEffect(() => {
    if (compact) updateUi({ sidebar: false, windows: false });
  }, [compact]);

  const nav =
    page && isSettingsPage(page) ? (
      <SettingsNav page={page} />
    ) : (
      <ChatSidebar />
    );
  return (
    <>
      {welcome ? (
        <Outlet />
      ) : compact ? (
        <div className="relative h-full">
          <Outlet />
          {sidebar && (
            <div
              className="dialog-backdrop absolute inset-0 z-40"
              onClick={(event) => {
                const chose = (event.target as Element).closest("a,button");
                if (chose || event.target === event.currentTarget)
                  updateUi({ sidebar: false });
              }}
            >
              <div className="h-full w-72 border-e">{nav}</div>
            </div>
          )}
        </div>
      ) : (
        <Group {...layout} className="h-full">
          <ClosablePanel
            id="sidebar"
            open={sidebar}
            onOpenChange={(open) => updateUi({ sidebar: open })}
            defaultSize={264}
            minSize={210}
            maxSize={420}
            groupResizeBehavior="preserve-pixel-size"
          >
            {nav}
          </ClosablePanel>
          <Divider />
          <Panel id="page" minSize={360} className="min-w-0">
            <Outlet />
          </Panel>
        </Group>
      )}
      <Palette commands={commands} />
      <Shortcuts commands={commands} />
      <DeleteDialog />
      <Offline />
      <Notice />
    </>
  );
}

/** Films only what is on screen: all windows, the active one, a small one in the corner, or none. */
function useShownWindows() {
  const { windows: panel } = useUi();
  const which = useSetting("windows");
  const driving = useOpen(({ chat }) => chat?.hold === "driving");
  const reviewing = useOpen(({ review }) => review !== null);
  const mini = useMiniPreview() !== null;
  const hidden = useSyncExternalStore(
    (listener) => {
      document.addEventListener("visibilitychange", listener);
      return () => document.removeEventListener("visibilitychange", listener);
    },
    () => document.hidden,
  );
  const shown = hidden
    ? "none"
    : panel
      ? reviewing
        ? "none"
        : which === "all" || driving
          ? "all"
          : "active"
      : mini
        ? "mini"
        : "none";
  useEffect(() => showWindows(shown), [shown]);
  useEffect(() => () => showWindows("none"), []);
}

export function ChatPage() {
  const { chatId } = useParams({ from: "/chat/$chatId" });
  const { windows } = useUi();
  const compact = useNarrow();
  const summary = useSummary(chatId);
  const chat = useOpen((value) => (value.id === chatId ? value.chat : null));
  const loaded = useStore(ready);
  const layout = useDefaultLayout({
    id: "chat-studio:chat",
    panelIds: ["chat", "windows"],
  });
  useEffect(() => openChat(chatId), [chatId]);
  useEffect(() => () => openChat(null), []);
  useShownWindows();

  if (loaded && !summary) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-1 text-sm">
        <p className="font-medium">This chat does not exist</p>
        <p className="text-muted-foreground">
          It was deleted, or it belongs to another worktree.
        </p>
      </main>
    );
  }
  if (!chat || !summary) return <main className="h-full" aria-busy="true" />;
  if (compact)
    return windows ? <Stage /> : <ChatView chat={chat} summary={summary} />;
  return (
    <Group {...layout} className="h-full">
      <Panel id="chat" minSize={360} className="min-w-0">
        <ChatView chat={chat} summary={summary} />
      </Panel>
      <Divider />
      <ClosablePanel
        id="windows"
        open={windows}
        onOpenChange={(open) => updateUi({ windows: open })}
        defaultSize="46%"
        minSize={320}
      >
        <Stage />
      </ClosablePanel>
    </Group>
  );
}
