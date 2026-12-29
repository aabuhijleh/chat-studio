import {
  CheckIcon,
  FolderIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
  XIcon,
} from "lucide-react";

import { Link } from "@tanstack/react-router";

import { cn } from "~/lib/utils";
import { agents, apps, forgetNote } from "~/session/studio";
import {
  type Settings,
  updateSettings,
  useSetting,
  useSettings,
} from "~/settings";
import {
  BUILT_IN_THEMES,
  DEFAULT_DARK_COLORS,
  DEFAULT_LIGHT_COLORS,
  getThemeColorsForAppearance,
  type ThemeColors,
} from "~/theme/palettes";

import { AgentPicker, useDefaultAgent } from "../agent-picker";
import { Help, LogoTile, SetUpLink, stateOf } from "../agent-state";
import { AgentLogo } from "../logos";
import { Button } from "../ui/button";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { type SettingsPage } from "./catalog";
import { LogSettings } from "./logs";
import { LookSettings } from "./look";
import { Row, Section, SelectRow, SliderRow, SwitchRow } from "./parts";
import { Running } from "./running";
import { ShortcutSettings } from "./shortcuts";
import { StorageSettings } from "./storage";
import { VoiceSettings } from "./voice";

export const PALETTES: {
  id: string;
  label: string;
  colors: (dark: boolean) => ThemeColors;
}[] = [
  {
    id: "default",
    label: "Studio",
    colors: (dark) => (dark ? DEFAULT_DARK_COLORS : DEFAULT_LIGHT_COLORS),
  },
  ...BUILT_IN_THEMES.map((theme) => ({
    id: theme.id,
    label: theme.label,
    colors: (dark: boolean) =>
      getThemeColorsForAppearance(theme, dark ? "dark" : "light") ??
      theme.colors,
  })),
];

/** The app in miniature, painted with a theme's own colors. */
function ThemeCard({
  palette,
  dark,
}: {
  palette: (typeof PALETTES)[number];
  dark: boolean;
}) {
  const colors = palette.colors(dark);
  const selected = useSettings().palette === palette.id;
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => updateSettings({ palette: palette.id })}
      className={cn(
        "cursor-pointer rounded-xl border p-1.5 text-start outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
        selected && "border-primary bg-accent",
      )}
    >
      <span
        className="flex h-24 overflow-hidden rounded-lg border"
        style={{ background: colors.canvas, borderColor: colors.border }}
      >
        <span
          className="flex w-1/3 flex-col gap-1.5 p-2"
          style={{ background: colors.sidebar }}
        >
          {[70, 90, 55].map((width) => (
            <span
              key={width}
              className="h-1.5 rounded-full opacity-45"
              style={{
                width: `${width}%`,
                background: colors.sidebarMutedForeground,
              }}
            />
          ))}
        </span>
        <span className="flex flex-1 flex-col gap-1.5 p-2">
          <span
            className="h-4 w-3/5 self-end rounded-md"
            style={{ background: colors.messageSurface }}
          />
          <span
            className="h-1.5 w-4/5 rounded-full opacity-50"
            style={{ background: colors.text }}
          />
          <span
            className="h-1.5 w-1/2 rounded-full opacity-50"
            style={{ background: colors.text }}
          />
          <span
            className="mt-auto flex h-6 items-center justify-end rounded-md border px-1.5"
            style={{
              background: colors.surfaceRaised,
              borderColor: colors.border,
            }}
          >
            <span
              className="size-3 rounded-full"
              style={{ background: colors.messageAction }}
            />
          </span>
        </span>
      </span>
      <span className="flex h-7 items-center justify-between px-1 pt-1 text-sm font-medium">
        {palette.label}
        {selected && <CheckIcon className="size-4" />}
      </span>
    </button>
  );
}

function Appearance() {
  const { mode, palette } = useSettings();
  const dark = document.documentElement.classList.contains("dark");
  return (
    <>
      <Section title="Theme">
        <Row
          id="mode"
          control={
            <ToggleGroup
              aria-label="Light or dark"
              value={[mode]}
              onValueChange={([value]) =>
                value && updateSettings({ mode: value as Settings["mode"] })
              }
            >
              <ToggleGroupItem value="system">
                <MonitorIcon />
                System
              </ToggleGroupItem>
              <ToggleGroupItem value="light">
                <SunIcon />
                Light
              </ToggleGroupItem>
              <ToggleGroupItem value="dark">
                <MoonIcon />
                Dark
              </ToggleGroupItem>
            </ToggleGroup>
          }
        />
        <Row
          id="palette"
          reset={
            palette === "default"
              ? undefined
              : () => updateSettings({ palette: "default" })
          }
        >
          <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2.5">
            {PALETTES.map((item) => (
              <ThemeCard key={item.id} palette={item} dark={dark} />
            ))}
          </div>
        </Row>
      </Section>
      <Section title="Reading">
        <SliderRow id="contrast" min={70} max={140} step={5} unit="%" />
        <SliderRow id="fontSize" min={13} max={20} unit="px" />
        <SelectRow
          id="chatWidth"
          options={{
            narrow: "Narrow",
            comfortable: "Comfortable",
            wide: "Wide",
          }}
        />
      </Section>
      <Section title="Effects">
        <SliderRow id="glass" min={40} max={100} step={5} unit="%" />
        <SwitchRow id="reduceMotion" />
      </Section>
    </>
  );
}

function Apps() {
  const known = apps.use();
  return (
    <>
      <p className="px-1 text-sm text-pretty text-muted-foreground">
        The agent keeps short notes on each app you point it at, so the next
        video starts faster. Remove a note if the app has changed.
      </p>
      {known?.length === 0 && (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No notes yet. The agent writes them while it makes your first video of
          an app.
        </p>
      )}
      {known?.map((app) => (
        <Section
          key={app.project}
          title={app.name}
          note={
            <span className="flex items-center gap-1.5">
              <FolderIcon className="size-3.5" />
              {app.project}
            </span>
          }
        >
          {app.notes.map((note) => (
            <div
              key={note.id}
              className="flex min-h-11 items-center gap-3 ps-4 pe-2"
            >
              <span className="min-w-0 flex-1 py-2 text-sm wrap-break-word">
                {note.text}
              </span>
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={`Forget: ${note.text}`}
                onClick={() => forgetNote(note.id)}
              >
                <XIcon />
              </Button>
            </div>
          ))}
        </Section>
      ))}
    </>
  );
}

/** Which agents are here, and what to do about one that is not ready. */
function Agents() {
  const known = agents.use();
  return (
    <Section title="Agents">
      {known?.map((agent) => (
        <div
          key={agent.id}
          className="flex items-center gap-3 px-4 py-3.5 text-sm"
        >
          <LogoTile>
            <AgentLogo id={agent.id} />
          </LogoTile>
          <div className="min-w-0 flex-1">
            <div className="font-medium">{agent.name}</div>
            <p className="text-pretty text-muted-foreground">
              {agent.state === "broken" && agent.problem ? (
                <Help>{agent.problem}</Help>
              ) : (
                stateOf(agent)
              )}
            </p>
          </div>
          {agent.state !== "ready" && <SetUpLink agent={agent} />}
        </div>
      ))}
      {!known && (
        <p className="px-4 py-3.5 text-sm text-muted-foreground">Looking…</p>
      )}
      <Row
        id="welcome"
        control={
          <Button
            variant="outline"
            size="sm"
            render={<Link to="/welcome" aria-label="Open the welcome page" />}
          >
            Open
          </Button>
        }
      />
    </Section>
  );
}

function Agent() {
  const usual = useDefaultAgent();
  const chosen = useSetting("agent");
  return (
    <>
      <Agents />
      <Section title="New chats">
        <Row
          id="agent"
          reset={chosen ? () => updateSettings({ agent: null }) : undefined}
          control={
            usual ? (
              <AgentPicker
                wide
                value={usual}
                onChange={(agent) => updateSettings({ agent })}
              />
            ) : (
              <span className="text-sm text-muted-foreground">
                No agent is ready
              </span>
            )
          }
        />
      </Section>
      <Section title="How it works">
        <SelectRow
          id="atOnce"
          options={{ "1": "One", "2": "Two", "3": "Three", "5": "Five" }}
        />
        <SelectRow
          id="windows"
          options={{ all: "Show all", follow: "Show the active one" }}
        />
      </Section>
    </>
  );
}

export function SettingsContent({ page }: { page: SettingsPage }) {
  switch (page) {
    case "appearance":
      return <Appearance />;
    case "shortcuts":
      return <ShortcutSettings />;
    case "chat":
      return (
        <Section title="Messages">
          <SelectRow
            id="followUp"
            options={{ steer: "Send now", queue: "Send after this video" }}
          />
          <SwitchRow id="showReasons" />
          <SwitchRow id="showFailedTries" />
        </Section>
      );
    case "agent":
      return <Agent />;
    case "storage":
      return <StorageSettings />;
    case "running":
      return <Running />;
    case "apps":
      return <Apps />;
    case "look":
      return <LookSettings />;
    case "logs":
      return <LogSettings />;
    case "video":
      return (
        <>
          <Section title="New videos">
            <SelectRow
              id="videoSize"
              options={{
                "1280×720": "1280 × 720, wide",
                "1920×1080": "1920 × 1080, wide",
                "1080×1920": "1080 × 1920, tall",
              }}
            />
            <SelectRow id="fps" options={{ "30": "30", "60": "60" }} />
            <SwitchRow id="captions" />
          </Section>
          <Section title="In the chat">
            <SwitchRow id="autoplay" />
          </Section>
        </>
      );
    case "voice":
      return <VoiceSettings />;
  }
}
