import { describeTurn } from "@chat-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  BotIcon,
  ChevronRightIcon,
  CornerDownLeftIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  Settings2Icon,
  SunIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import type { Command as AppCommand } from "~/commands";
import type { HotkeyId } from "~/hotkeys";
import { currentGroups, open } from "~/session/studio";
import { applyLook, type Settings, settings, updateSettings } from "~/settings";
import { type PalettePage, updateUi, useUi } from "~/ui";

import { TurnDot } from "./turn-dot";
import { PAGES, SETTINGS, type SettingId } from "./settings/catalog";
import { PALETTES } from "./settings/pages";
import { Keys } from "./tip";
import { Button } from "./ui/button";
import {
  Command,
  CommandDialog,
  CommandDialogPopup,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
} from "./ui/command";
import { Kbd, KbdGroup } from "./ui/kbd";

interface Item {
  value: string;
  title: string;
  icon: ReactNode;
  detail?: string;
  /** Extra words that find it. */
  also?: string;
  hotkey?: HotkeyId;
  /** Opens another list instead of closing. */
  opens?: PalettePage;
  /** Shown on the page while the row is highlighted. */
  look?: Pick<Settings, "mode" | "palette">;
  run?: () => void;
}
interface Group {
  title: string;
  items: Item[];
}

function useGroups(page: PalettePage, commands: AppCommand[]): Group[] {
  const navigate = useNavigate();
  if (page === "theme") {
    const { mode, palette } = settings.get();
    const modes = [
      ["system", "System", MonitorIcon],
      ["light", "Light", SunIcon],
      ["dark", "Dark", MoonIcon],
    ] as const;
    return [
      {
        title: "Theme",
        items: PALETTES.map(({ id, label, colors }) => ({
          value: `theme:${id}`,
          title: label,
          detail: id === palette ? "In use" : undefined,
          icon: (
            <span
              className="size-4 rounded-full border border-foreground/20"
              style={{ background: colors(true).messageAction }}
            />
          ),
          look: { mode, palette: id },
          run: () => updateSettings({ palette: id }),
        })),
      },
      {
        title: "Light or dark",
        items: modes.map(([id, title, Icon]) => ({
          value: `mode:${id}`,
          title,
          detail: id === mode ? "In use" : undefined,
          icon: <Icon />,
          look: { mode: id, palette },
          run: () => updateSettings({ mode: id }),
        })),
      },
    ];
  }
  if (page === "settings") {
    return Object.entries(PAGES).map(([id, { title, icon: Icon }]) => ({
      title,
      items: (Object.keys(SETTINGS) as SettingId[])
        .filter((setting) => SETTINGS[setting].page === id)
        .map((setting) => ({
          value: `setting:${setting}`,
          title: SETTINGS[setting].title,
          detail: SETTINGS[setting].detail,
          also: `${title} ${SETTINGS[setting].also}`,
          icon: <Icon />,
          run: () =>
            void navigate({
              to: "/settings/$page",
              params: { page: id },
              hash: setting,
            }),
        })),
    }));
  }
  const from = (group: AppCommand["group"]): Item[] =>
    commands
      .filter(
        (command) =>
          command.group === group &&
          command.available &&
          command.id !== "palette.open",
      )
      .map(({ id, title, icon: Icon, run }) => ({
        value: id,
        title,
        icon: <Icon />,
        hotkey: id,
        run,
      }));
  return [
    ...(open.get().id
      ? [{ title: "This chat", items: from("This chat") }]
      : []),
    {
      title: "Chats",
      items: currentGroups()
        .flatMap((group) => group.chats)
        .map((chat) => {
          const view = describeTurn(chat);
          return {
            value: `chat:${chat.id}`,
            title: chat.title,
            detail: view.title,
            icon: (
              <span className="flex size-4 items-center justify-center">
                <TurnDot tone={view.tone} />
              </span>
            ),
            run: () =>
              void navigate({
                to: "/chat/$chatId",
                params: { chatId: chat.id },
              }),
          };
        }),
    },
    {
      title: "Go to",
      items: [
        ...from("Go to"),
        {
          value: "go:welcome",
          title: "Set up an agent",
          also: "welcome install sign in claude codex",
          icon: <BotIcon />,
          run: () => void navigate({ to: "/welcome" }),
        },
      ],
    },
    {
      title: "View",
      items: [
        {
          value: "open:theme",
          title: "Change theme",
          also: "color dark light",
          icon: <PaletteIcon />,
          opens: "theme",
        },
        {
          value: "open:settings",
          title: "Find a setting",
          icon: <Settings2Icon />,
          opens: "settings",
        },
        ...from("View"),
      ],
    },
  ];
}

const matches = (item: Item, group: string, words: string[]) => {
  const text =
    `${item.title} ${item.detail ?? ""} ${item.also ?? ""} ${group}`.toLowerCase();
  return words.every((word) => text.includes(word));
};

function PaletteBody({
  page,
  commands,
}: {
  page: PalettePage;
  commands: AppCommand[];
}) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = useGroups(page, commands)
    .map((group) => ({
      ...group,
      // A long list of chats is found by typing, not by scrolling.
      items: group.items
        .filter((item) => matches(item, group.title, words))
        .slice(0, group.title === "Chats" ? 12 : 100),
    }))
    .filter((group) => group.items.length > 0);
  // Typing in the main list also reaches settings, so you need not know where something lives.
  const settingsToo = useGroups("settings", commands).flatMap((group) =>
    page === "root" && words.length > 0
      ? group.items.filter((item) => matches(item, group.title, words))
      : [],
  );
  const shown =
    settingsToo.length > 0
      ? [...groups, { title: "Settings", items: settingsToo.slice(0, 6) }]
      : groups;

  const choose = (item: Item) => {
    if (item.opens) return updateUi({ palette: item.opens });
    updateUi({ palette: null });
    // Let the dialog give focus back first, so an action such as “Write a message” can take it.
    setTimeout(() => item.run?.(), 0);
  };
  return (
    <Command
      items={shown}
      mode="none"
      value={query}
      onValueChange={(value) => setQuery(value)}
      onItemHighlighted={(item) => {
        const { look } = (item ?? {}) as Partial<Item>;
        if (page === "theme") applyLook(look);
      }}
    >
      <div className="flex items-center">
        {page !== "root" && (
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label="Back"
            className="ms-2.5"
            onClick={() => updateUi({ palette: "root" })}
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <CommandInput
            placeholder={
              {
                root: "Search chats, actions and settings",
                theme: "Choose a theme",
                settings: "Find a setting",
              }[page]
            }
            onKeyDown={(event) => {
              if (event.key === "Backspace" && query === "" && page !== "root")
                updateUi({ palette: "root" });
            }}
          />
        </div>
      </div>
      <CommandPanel className="flex max-h-[min(28rem,70vh)] min-h-0 flex-col">
        {shown.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Nothing matches “{query}”
          </p>
        )}
        <CommandList>
          {shown.map((group) => (
            <CommandGroup key={group.title} items={group.items}>
              <CommandGroupLabel>{group.title}</CommandGroupLabel>
              {group.items.map((item) => (
                <CommandItem
                  key={item.value}
                  value={item}
                  onClick={() => choose(item)}
                  className="gap-2.5"
                >
                  <span className="flex shrink-0 text-muted-foreground [&_svg]:size-4">
                    {item.icon}
                  </span>
                  <span className="truncate">{item.title}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {item.detail}
                  </span>
                  {item.hotkey && <Keys id={item.hotkey} />}
                  {item.opens && (
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandPanel>
      <CommandFooter>
        <div className="flex items-center gap-3">
          <KbdGroup>
            <Kbd>
              <ArrowUpIcon />
            </Kbd>
            <Kbd>
              <ArrowDownIcon />
            </Kbd>
            Move
          </KbdGroup>
          <KbdGroup>
            <Kbd>
              <CornerDownLeftIcon />
            </Kbd>
            {page === "theme" ? "Use theme" : "Open"}
          </KbdGroup>
          {page !== "root" && (
            <KbdGroup>
              <Kbd>⌫</Kbd>
              Back
            </KbdGroup>
          )}
        </div>
        <KbdGroup>
          <Kbd>Esc</Kbd>
          Close
        </KbdGroup>
      </CommandFooter>
    </Command>
  );
}

export function Palette({ commands }: { commands: AppCommand[] }) {
  const { palette } = useUi();
  const [last, setLast] = useState<PalettePage>("root");
  if (palette && palette !== last) setLast(palette);
  return (
    <CommandDialog
      open={palette !== null}
      onOpenChange={(open) => {
        updateUi({ palette: open ? "root" : null });
        if (!open) applyLook();
      }}
    >
      <CommandDialogPopup aria-label="Command palette">
        <PaletteBody key={last} page={last} commands={commands} />
      </CommandDialogPopup>
    </CommandDialog>
  );
}
