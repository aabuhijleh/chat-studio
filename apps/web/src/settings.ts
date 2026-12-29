import {
  type CursorStyle,
  DEFAULT_SETTINGS,
  type Look,
  readSettings,
  type Settings,
} from "@chat-studio/contracts";

import { call } from "./session/api";
import { createStore, useStore } from "./lib/store";
import {
  APP_THEME_VARIABLES,
  BUILT_IN_THEMES,
  getThemeColorsForAppearance,
  type ThemeColorRole,
} from "./theme/palettes";
import { notify } from "./ui";

export { DEFAULT_SETTINGS, type Settings };

const KEY = "chat-studio:settings";

/** The server keeps the settings. This copy only makes the first picture look right. */
function remembered(): Settings {
  try {
    return readSettings(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export const settings = createStore(remembered());
export const useSettings = () => useStore(settings);
export const useSetting = <K extends keyof Settings>(key: K) =>
  useStore(settings, (value) => value[key]);

let waiting: Partial<Settings> = {};
let timer: ReturnType<typeof setTimeout> | undefined;

/** Shows a change at once and saves it a moment later, so a slider does not send every step. */
export function updateSettings(change: Partial<Settings>) {
  settings.set((value) => ({ ...value, ...change }));
  waiting = { ...waiting, ...change };
  clearTimeout(timer);
  timer = setTimeout(() => {
    const change = waiting;
    waiting = {};
    call("settings.set", { change }).catch((error: Error) =>
      notify(error.message),
    );
  }, 180);
}

/** Takes the server's settings, but keeps what you are changing right now. */
export const receiveSettings = (next: Settings) =>
  settings.set({ ...next, ...waiting });

const sameCursor = (one: CursorStyle, other: CursorStyle) =>
  one.shape === other.shape &&
  one.path === other.path &&
  one.image === other.image;

export const updateLook = (change: Partial<Look>) => {
  const value = settings.get();
  const look = { ...value.look, ...change };
  const { cursor } = look;
  const own = cursor.shape === "image" || cursor.shape === "path";
  updateSettings({
    look,
    ...(own &&
      !value.addedCursors.some((each) => sameCursor(each, cursor)) && {
        addedCursors: [...value.addedCursors, cursor].slice(-8),
      }),
  });
};

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const CHAT_WIDTHS = { narrow: "38rem", comfortable: "46rem", wide: "58rem" };

/** Paints a look on the page. The command palette also uses it to preview a theme before you pick it. */
export function applyLook(
  { mode, palette }: Pick<Settings, "mode" | "palette"> = settings.get(),
) {
  const root = document.documentElement;
  const dark = mode === "dark" || (mode === "system" && systemDark.matches);
  const theme = BUILT_IN_THEMES.find(({ id }) => id === palette);
  const colors =
    theme && getThemeColorsForAppearance(theme, dark ? "dark" : "light");
  root.classList.toggle("dark", dark);
  for (const role of Object.keys(APP_THEME_VARIABLES) as ThemeColorRole[]) {
    if (colors) root.style.setProperty(APP_THEME_VARIABLES[role], colors[role]);
    else root.style.removeProperty(APP_THEME_VARIABLES[role]);
  }
  if (colors) root.dataset.themeId = palette;
  else delete root.dataset.themeId;
}

function applySettings() {
  const value = settings.get();
  const root = document.documentElement;
  applyLook(value);
  root.style.setProperty(
    "--appearance-contrast-base",
    `${Math.min(value.contrast, 100)}%`,
  );
  root.style.setProperty(
    "--appearance-contrast-boost",
    `${Math.max(value.contrast - 100, 0)}%`,
  );
  root.style.setProperty(
    "--appearance-contrast-border-boost",
    `${Math.max(value.contrast - 100, 0) / 4}%`,
  );
  root.style.setProperty("--glass-opacity", `${value.glass}%`);
  root.style.setProperty("--ui-font-size", `${value.fontSize}px`);
  root.style.setProperty(
    "--chat-content-max-width",
    CHAT_WIDTHS[value.chatWidth],
  );
  root.toggleAttribute("data-reduce-motion", value.reduceMotion);
}

applySettings();
systemDark.addEventListener("change", applySettings);
settings.subscribe(() => {
  applySettings();
  try {
    localStorage.setItem(KEY, JSON.stringify(settings.get()));
  } catch {
    // Without it the page only starts in the default look.
  }
});
