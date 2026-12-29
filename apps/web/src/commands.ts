import { describeTurn } from "@chat-studio/contracts";
import {
  type UseHotkeyDefinition,
  useAppHotkeys,
  useHotkeys,
} from "@tanstack/react-hotkeys";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BellRingIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  HandIcon,
  KeyboardIcon,
  type LucideIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PaperclipIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PauseIcon,
  PlayIcon,
  RadioIcon,
  SearchIcon,
  SettingsIcon,
  SquareIcon,
  SquarePenIcon,
  Trash2Icon,
  Volume2Icon,
} from "lucide-react";

import { chooseFiles, focusComposer } from "./components/composer";
import { appHotkeys, type HotkeyId } from "./hotkeys";
import {
  backToLive,
  currentGroups,
  doInChat,
  moveReview,
  open as openStore,
  toggleControl,
  togglePause,
  useOpen,
  useSummary,
} from "./session/studio";
import { settings, updateLook, updateSettings } from "./settings";
import { player, ui, updateUi } from "./ui";

export interface Command {
  id: HotkeyId;
  title: string;
  icon: LucideIcon;
  /** Commands about the open chat come first in the palette. */
  group: "This chat" | "Go to" | "View";
  /** Left out of the palette when it would do nothing right now. */
  available: boolean;
  run: () => void;
}

/** The one list of actions. Shortcuts and the command palette both run from it. */
export function useCommands(): Command[] {
  const navigate = useNavigate();
  const open = useOpen((value) => value.id);
  const turn = useSummary(open ?? "")?.turn;
  const reviewing = useOpen((value) => value.review !== null);
  const inWork = turn === "working" || turn === "paused";
  const goTo = (chatId?: string) =>
    chatId && void navigate({ to: "/chat/$chatId", params: { chatId } });
  const neighbour = (by: number) => {
    // The order you see in the sidebar.
    const order = currentGroups().flatMap((group) => group.chats);
    const at = order.findIndex((chat) => chat.id === open);
    goTo(order[(at + by + order.length) % order.length]?.id);
  };
  const command = (
    id: HotkeyId,
    group: Command["group"],
    icon: LucideIcon,
    run: () => void,
    available = true,
    title: string = appHotkeys[id].meta?.name ?? id,
  ): Command => ({ id, group, icon, run, available, title });

  return [
    command(
      "agent.pause",
      "This chat",
      turn === "paused" ? PlayIcon : PauseIcon,
      () => togglePause(open!),
      inWork,
      turn === "paused" ? "Resume the agent" : "Pause the agent",
    ),
    command(
      "agent.control",
      "This chat",
      HandIcon,
      () => toggleControl(open!),
      inWork || turn === "driving",
      turn === "driving" ? "Hand back control" : "Take control",
    ),
    command(
      "agent.stop",
      "This chat",
      SquareIcon,
      () => doInChat(open!, "stop"),
      turn !== undefined && turn !== "yours",
    ),
    command(
      "video.play",
      "This chat",
      PlayIcon,
      () => player.get()?.toggle(),
      turn === "yours",
    ),
    command(
      "video.comment",
      "This chat",
      MessageSquarePlusIcon,
      () => player.get()?.comment(),
      turn === "yours",
    ),
    command("step.live", "This chat", RadioIcon, backToLive, reviewing),
    command(
      "step.previous",
      "This chat",
      ChevronLeftIcon,
      () => moveReview(-1),
      turn !== undefined && turn !== "question",
    ),
    command(
      "step.next",
      "This chat",
      ChevronRightIcon,
      () => moveReview(1),
      reviewing,
    ),
    command(
      "chat.delete",
      "This chat",
      Trash2Icon,
      () => updateUi({ deleting: open }),
      turn !== undefined,
    ),
    command("composer.focus", "This chat", MessageSquareIcon, focusComposer),
    command("composer.attach", "This chat", PaperclipIcon, chooseFiles),
    command(
      "chat.new",
      "Go to",
      SquarePenIcon,
      () => void navigate({ to: "/new" }),
    ),
    command("chat.turn", "Go to", BellRingIcon, () =>
      goTo(
        currentGroups()
          .flatMap((group) => group.chats)
          .find(
            (chat) => chat.id !== open && describeTurn(chat).group === "yours",
          )?.id,
      ),
    ),
    command("chat.next", "Go to", ArrowDownIcon, () => neighbour(1)),
    command("chat.previous", "Go to", ArrowUpIcon, () => neighbour(-1)),
    command(
      "app.settings",
      "Go to",
      SettingsIcon,
      () =>
        void navigate({
          to: "/settings/$page",
          params: { page: "appearance" },
        }),
    ),
    command("app.shortcuts", "Go to", KeyboardIcon, () =>
      updateUi({ shortcuts: true }),
    ),
    command("sound.toggle", "View", Volume2Icon, () =>
      updateLook({ soundOn: !settings.get().look.soundOn }),
    ),
    command("view.sidebar", "View", PanelLeftIcon, () =>
      updateUi({ sidebar: !ui.get().sidebar }),
    ),
    command(
      "view.windows",
      "View",
      PanelRightIcon,
      () => updateUi({ windows: !ui.get().windows }),
      openStore.get().id !== null,
    ),
    command(
      "view.layout",
      "View",
      Columns2Icon,
      () =>
        updateSettings({
          windows: settings.get().windows === "all" ? "follow" : "all",
        }),
      openStore.get().id !== null,
    ),
    command("palette.open", "View", SearchIcon, () =>
      updateUi({ palette: ui.get().palette ? null : "root" }),
    ),
  ];
}

/** Binds every command to its key. Keys rest while a dialog is open, apart from the palette's own. */
export function useCommandHotkeys(commands: Command[], dialogOpen: boolean) {
  const hotkeys = useAppHotkeys();
  useHotkeys(
    commands.map(({ id, run, available }): UseHotkeyDefinition => ({
      hotkey: hotkeys[id],
      callback: run,
      options: { enabled: available && (!dialogOpen || id === "palette.open") },
    })),
  );
}
