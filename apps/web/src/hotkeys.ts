import { defineAppHotkeys } from "@tanstack/react-hotkeys";

/** Every shortcut in the app. Settings and the command palette read this same list. */
export const appHotkeys = defineAppHotkeys({
  "palette.open": {
    hotkey: "Mod+K",
    meta: { name: "Open the command palette" },
  },
  "chat.new": { hotkey: "Mod+Shift+O", meta: { name: "New chat" } },
  "chat.next": { hotkey: "J", meta: { name: "Next chat" } },
  "chat.previous": { hotkey: "K", meta: { name: "Previous chat" } },
  "chat.turn": {
    hotkey: "G",
    meta: { name: "Go to the next chat that needs you" },
  },
  "chat.delete": {
    hotkey: "Mod+Shift+Backspace",
    meta: { name: "Delete this chat" },
  },
  "composer.focus": { hotkey: "/", meta: { name: "Write a message" } },
  "composer.attach": { hotkey: "Mod+Shift+U", meta: { name: "Attach files" } },
  "agent.pause": {
    hotkey: "Mod+.",
    meta: { name: "Pause or resume the agent" },
  },
  "agent.stop": { hotkey: "Mod+Shift+X", meta: { name: "Stop the agent" } },
  "agent.control": { hotkey: "T", meta: { name: "Take or hand back control" } },
  "step.previous": { hotkey: "[", meta: { name: "Look at the previous step" } },
  "step.next": { hotkey: "]", meta: { name: "Look at the next step" } },
  "step.live": { hotkey: "L", meta: { name: "Go back to live" } },
  "video.play": {
    hotkey: "P",
    meta: { name: "Play or pause the latest video" },
  },
  "video.comment": { hotkey: "C", meta: { name: "Point at this moment" } },
  "sound.toggle": {
    hotkey: "M",
    meta: { name: "Turn click sounds on or off" },
  },
  "view.sidebar": { hotkey: "Mod+B", meta: { name: "Show or hide chats" } },
  "view.windows": {
    hotkey: "Mod+Alt+B",
    meta: { name: "Show or hide windows" },
  },
  "view.layout": {
    hotkey: "V",
    meta: { name: "All windows or only the active one" },
  },
  "app.settings": { hotkey: "Mod+,", meta: { name: "Open settings" } },
  "app.shortcuts": { hotkey: "?", meta: { name: "See all shortcuts" } },
});

declare module "@tanstack/react-hotkeys" {
  interface Register {
    appHotkeys: typeof appHotkeys;
  }
}

export type HotkeyId = keyof typeof appHotkeys;

type Area = HotkeyId extends `${infer Name}.${string}` ? Name : never;
const GROUPS: Record<Area, string> = {
  palette: "Everywhere",
  app: "Everywhere",
  chat: "Chats",
  composer: "Writing",
  agent: "While the agent works",
  step: "Looking back",
  video: "Videos",
  sound: "Videos",
  view: "Layout",
};
/** The heading a shortcut stands under, in settings and in the docs. */
export const groupOf = (id: HotkeyId) => GROUPS[id.split(".")[0] as Area];
