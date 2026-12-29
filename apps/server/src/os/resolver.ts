import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { Refusal } from "../refusal";
import { HOST, type Host } from "./host";

/** Homebrew's folders: a new Mac, an older Mac, and Linux. */
const BREW = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/home/linuxbrew/.linuxbrew/bin",
];
const BINS = [...BREW, "/usr/bin", "/bin"];
const WINDOWS = "/mnt/c/Windows";

interface Needed {
  /** Looked at before the usual folders. */
  places?: string[];
  /** When the file has another name than the program. */
  names?: string[];
  help: string | Record<Host, string>;
}

const PACKAGE = "Install it with your system's package manager.";
const PART_OF_WINDOWS = "It is part of Windows.";

/** The official way to get each agent. Homebrew has them too, but there Claude Code does not update itself. */
export const INSTALL = {
  claude: "curl -fsSL https://claude.ai/install.sh | bash",
  codex:
    "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
};

/** Every program Chat Studio needs from outside itself. Nothing else may look for one. */
const PROGRAMS = {
  ffmpeg: { help: "Install it with “brew install ffmpeg”, then try again." },
  ffprobe: {
    help: "It comes with ffmpeg. Install that with “brew install ffmpeg”.",
  },
  claude: {
    places: [
      join(homedir(), ".local/bin/claude"),
      join(homedir(), ".claude/local/claude"),
    ],
    help: `Install it with “${INSTALL.claude}”, run “claude” once to sign in, then try again.`,
  },
  codex: {
    places: [join(homedir(), ".local/bin/codex")],
    help: `Install it with “${INSTALL.codex}”, run “codex login” to sign in, then try again.`,
  },
  chrome: {
    places: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      join(
        homedir(),
        "Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      ),
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ],
    names: [
      "google-chrome",
      "google-chrome-stable",
      "chromium",
      "chromium-browser",
    ],
    help: {
      mac: "Install it with “brew install --cask google-chrome”, then try again.",
      linux:
        "Install the .deb or .rpm package from google.com/chrome, then try again.",
      wsl: "Install Chrome for Linux inside WSL, with the .deb or .rpm package from google.com/chrome. The Chrome in Windows does not work here.",
    },
  },
  git: { help: "Install it with “brew install git”, then try again." },
  bash: { places: ["/bin/bash"], help: PACKAGE },
  curl: { help: PACKAGE },
  ps: {
    places: ["/bin/ps"],
    help: `${PACKAGE} It is in “procps”.`,
  },
  portless: {
    places: [join(homedir(), ".bun/bin/portless")],
    help: "It is optional.",
  },
  "xdg-open": { help: `${PACKAGE} It is in “xdg-utils”.` },
  systemctl: { help: "It is part of systemd." },
  zenity: { help: PACKAGE },
  kdialog: { help: PACKAGE },
  "notify-send": { help: `${PACKAGE} It is in “libnotify”.` },
  "secret-tool": { help: `${PACKAGE} It is in “libsecret”.` },
  wslpath: { help: "It is part of WSL." },
  "explorer.exe": {
    places: [`${WINDOWS}/explorer.exe`],
    help: PART_OF_WINDOWS,
  },
  "powershell.exe": {
    places: [`${WINDOWS}/System32/WindowsPowerShell/v1.0/powershell.exe`],
    help: PART_OF_WINDOWS,
  },
} satisfies Record<string, Needed>;
export type Program = keyof typeof PROGRAMS;

/** Such as CHAT_STUDIO_CODEX. Set it to use another file. */
const variable = (program: Program) =>
  `CHAT_STUDIO_${program.toUpperCase().replaceAll(/\W/g, "_")}`;

/** WSL adds the folders of Windows to PATH. Only an .exe runs from there: its “claude” is a script for Windows. */
const runsHere = (file: string) =>
  HOST !== "wsl" || file.endsWith(".exe") || !/^\/mnt\/[a-z]\//i.test(file);

/** An explicit choice wins, then the usual places, then PATH. An app started from the Dock has almost no PATH. */
export function find(program: Program): string | null {
  const { places = [], names = [program] }: Needed = PROGRAMS[program];
  const chosen = process.env[variable(program)];
  if (chosen) return existsSync(chosen) ? chosen : null;
  const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const files = [...BINS, ...path, "/snap/bin"]
    .flatMap((folder) => names.map((name) => join(folder, name)))
    .filter(runsHere);
  return [...places, ...files].find((file) => existsSync(file)) ?? null;
}

/** What to do when a program is missing, on this system. */
export function helpFor(program: Program, host: Host = HOST): string {
  const { help }: Needed = PROGRAMS[program];
  return typeof help === "string" ? help : help[host];
}

export function need(program: Program): string {
  const found = find(program);
  if (!found)
    throw new Refusal(
      `${program} was not found. ${helpFor(program)}`,
      "missing",
    );
  return found;
}

/** True in the npm package, where the build sets it. False in a checkout. */
export const PACKAGED = process.env.CHAT_STUDIO_PACKAGED === "true";

/** The folder Chat Studio itself runs from. In the package, all code is one level below it. */
export const APP_ROOT = PACKAGED
  ? dirname(import.meta.dir)
  : dirname(dirname(dirname(dirname(import.meta.dir))));
const part = (packaged: string, source: string) =>
  join(APP_ROOT, PACKAGED ? packaged : source);
export const SERVER = part("dist/server.js", "apps/server/src/main.ts");
export const CLI = part("dist/cli.js", "apps/cli/src/main.ts");
/** The command as npm or Bun installed it. It finds Bun again at each start. */
export const LAUNCHER = PACKAGED ? join(APP_ROOT, "bin/chat-studio") : null;
export const SKILL = join(APP_ROOT, "skills/chat-studio/SKILL.md");
/** The page, already built. A checkout builds its own. */
export const BUILT_PAGE = PACKAGED ? join(APP_ROOT, "page") : null;

/** Runs this same Bun again, so nothing depends on another one being installed. */
export const BUN = process.execPath;

/** PATH for programs we start: theirs, plus where people's tools usually are. */
export const fullPath = () =>
  [
    ...new Set([
      ...(process.env.PATH ?? "").split(delimiter),
      dirname(BUN),
      join(homedir(), ".local/bin"),
      join(homedir(), ".bun/bin"),
      ...BINS,
      "/usr/sbin",
      "/sbin",
    ]),
  ]
    .filter(Boolean)
    .join(delimiter);
