import {
  ActivityIcon,
  AppWindowIcon,
  AudioLinesIcon,
  BotIcon,
  HardDriveIcon,
  KeyboardIcon,
  type LucideIcon,
  MessagesSquareIcon,
  MousePointer2Icon,
  ScrollTextIcon,
  PaletteIcon,
  VideoIcon,
} from "lucide-react";

export const PAGES = {
  appearance: { title: "Appearance", icon: PaletteIcon },
  shortcuts: { title: "Shortcuts", icon: KeyboardIcon },
  chat: { title: "Chat", icon: MessagesSquareIcon },
  agent: { title: "Agent", icon: BotIcon },
  apps: { title: "Apps it knows", icon: AppWindowIcon },
  look: { title: "Look and sound", icon: MousePointer2Icon },
  video: { title: "Video", icon: VideoIcon },
  voice: { title: "Voice", icon: AudioLinesIcon },
  storage: { title: "Storage", icon: HardDriveIcon },
  logs: { title: "Sessions and logs", icon: ScrollTextIcon },
  running: { title: "What is running", icon: ActivityIcon },
} satisfies Record<string, { title: string; icon: LucideIcon }>;

export type SettingsPage = keyof typeof PAGES;
export const isSettingsPage = (page: string): page is SettingsPage =>
  page in PAGES;

export const PAGE_GROUPS: { title: string; pages: SettingsPage[] }[] = [
  {
    title: "The app",
    pages: ["appearance", "shortcuts", "chat", "storage", "running"],
  },
  { title: "The agent", pages: ["agent", "apps", "logs"] },
  { title: "The result", pages: ["look", "video", "voice"] },
];

/** Each setting once: its row reads its words here, and search looks through the same list. */
export const SETTINGS = {
  mode: {
    page: "appearance",
    title: "Light or dark",
    detail: "System follows your computer",
    also: "theme mode",
  },
  palette: {
    page: "appearance",
    title: "Theme",
    detail: "Sets every color in the app",
    also: "color palette",
  },
  contrast: {
    page: "appearance",
    title: "Contrast",
    detail: "Makes text and lines stronger or softer",
    also: "accessibility",
  },
  glass: {
    page: "appearance",
    title: "Glass",
    detail: "How solid menus and dialogs look",
    also: "transparency blur opacity",
  },
  fontSize: {
    page: "appearance",
    title: "Text size",
    detail: "Scales the whole interface",
    also: "font zoom",
  },
  chatWidth: {
    page: "appearance",
    title: "Chat width",
    detail: "How wide messages and videos can grow",
    also: "layout column",
  },
  reduceMotion: {
    page: "appearance",
    title: "Reduce motion",
    detail: "Turns off animation in the app. Videos keep theirs",
    also: "accessibility animation",
  },
  hotkeys: {
    page: "shortcuts",
    title: "Keyboard shortcuts",
    detail: "",
    also: "keys keybindings hotkeys",
  },
  followUp: {
    page: "chat",
    title: "Enter while the agent works",
    detail: "The other choice is on Mod+Enter",
    also: "steer queue follow up",
  },
  showReasons: {
    page: "chat",
    title: "Say why",
    detail: "Shows the reason under what the agent is doing now",
    also: "explain reasoning",
  },
  showFailedTries: {
    page: "chat",
    title: "Show wrong turns",
    detail: "Keeps tries that did not work in the list of steps",
    also: "failed errors",
  },
  agent: {
    page: "agent",
    title: "Model and effort for new chats",
    detail: "You can change both in each chat, under the message box",
    also: "claude opus sonnet haiku codex openai gpt provider reasoning thinking effort",
  },
  welcome: {
    page: "agent",
    title: "Welcome page",
    detail: "Installs an agent and signs you in, step by step",
    also: "set up setup install sign in login onboarding first start claude codex openai chrome ffmpeg",
  },
  atOnce: {
    page: "agent",
    title: "Agents at the same time",
    detail: "More work at once needs more memory. The others wait their turn",
    also: "parallel limit concurrency",
  },
  windows: {
    page: "agent",
    title: "When an app has several windows",
    detail: "Show all of them, or only the one in use",
    also: "popup multi window layout",
  },
  notes: {
    page: "apps",
    title: "What the agent learned",
    detail: "",
    also: "memory notes remember apps paths folder",
  },
  folder: {
    page: "storage",
    title: "Folder for videos",
    detail: "",
    also: "location path disk move change where",
  },
  space: {
    page: "storage",
    title: "Disk space",
    detail: "",
    also: "size usage free footage",
  },
  login: {
    page: "running",
    title: "Start at login",
    detail:
      "Chat Studio starts in the background when you sign in to this computer. No window opens",
    also: "autostart startup boot launch background automatic",
  },
  version: {
    page: "running",
    title: "Version",
    detail: "",
    also: "update upgrade new release notes changelog about",
  },
  checkUpdates: {
    page: "running",
    title: "Look for updates",
    detail:
      "Asks GitHub once a day whether there is a new version. It installs nothing",
    also: "automatic upgrade new version release",
  },
  processes: {
    page: "running",
    title: "What is running",
    detail: "",
    also: "cpu memory processes resources browsers instances",
  },
  keepLogs: {
    page: "logs",
    title: "Keep logs for",
    detail:
      "Older logs are deleted. Large ones are split so no file passes 10 MB",
    also: "rotate retention history",
  },
  sessions: {
    page: "logs",
    title: "Sessions",
    detail: "",
    also: "log errors improve history",
  },
  preset: {
    page: "look",
    title: "Start from a look",
    detail: "",
    also: "preset style template",
  },
  backdrop: {
    page: "look",
    title: "Backdrop",
    detail: "What sits behind the windows",
    also: "background",
  },
  caption: {
    page: "look",
    title: "Caption style",
    detail: "",
    also: "subtitles text label",
  },
  shape: {
    page: "look",
    title: "Shape",
    detail: "Ask the agent for a new one, or add your own picture",
    also: "cursor pointer mouse svg png",
  },
  color: { page: "look", title: "Color", detail: "", also: "cursor" },
  size: { page: "look", title: "Size", detail: "", also: "cursor big small" },
  effect: {
    page: "look",
    title: "Click effect",
    detail: "What a click looks like",
    also: "ripple burst",
  },
  sound: {
    page: "look",
    title: "Sound",
    detail: "What a click sounds like",
    also: "audio",
  },
  soundOn: {
    page: "look",
    title: "Click sounds",
    detail: "Also on the bar above the app's windows",
    also: "mute off audio",
  },
  volume: { page: "look", title: "Volume", detail: "", also: "sound loud" },
  videoSize: {
    page: "video",
    title: "Size",
    detail: "New videos use this shape",
    also: "resolution 1080p vertical portrait",
  },
  fps: {
    page: "video",
    title: "Frames per second",
    detail: "60 looks smoother. 30 is made in half the time",
    also: "frame rate smooth speed",
  },
  captions: {
    page: "video",
    title: "Captions",
    detail: "Writes a short line under each step",
    also: "subtitles text",
  },
  autoplay: {
    page: "video",
    title: "Play new videos when they arrive",
    detail: "They start with the sound off",
    also: "autoplay",
  },
  narrate: {
    page: "voice",
    title: "Narrate videos",
    detail: "The agent writes a script, and a voice speaks it over the video",
    also: "voice over speech",
  },
  voiceModel: {
    page: "voice",
    title: "Voice model",
    detail: "The list comes from OpenRouter. Prices differ",
    also: "elevenlabs tts speech openrouter",
  },
  voice: {
    page: "voice",
    title: "Voice",
    detail: "",
    also: "speaker narrator",
  },
  voiceSpeed: { page: "voice", title: "Speed", detail: "", also: "voice pace" },
  apiKey: {
    page: "voice",
    title: "OpenRouter key",
    detail:
      "Kept on this computer: in the Keychain on a Mac, in the keyring or a private file on Linux. This page only sees whether there is one",
    also: "api key secret token",
  },
} satisfies Record<
  string,
  { page: SettingsPage; title: string; detail: string; also: string }
>;

export type SettingId = keyof typeof SETTINGS;

export function searchSettings(query: string): SettingId[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return (Object.keys(SETTINGS) as SettingId[]).filter((id) => {
    const { page, title, detail, also } = SETTINGS[id];
    const text =
      `${PAGES[page].title} ${title} ${detail} ${also}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
