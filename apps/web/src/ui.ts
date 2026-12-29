import { createStore, useStore } from "./lib/store";

export type PalettePage = "root" | "theme" | "settings";

export const ui = createStore({
  palette: null as PalettePage | null,
  shortcuts: false,
  sidebar: true,
  windows: true,
  /** The chat that a dialog asks to delete. */
  deleting: null as string | null,
  /** The chat whose name is being changed. */
  renaming: null as string | null,
  notice: null as string | null,
});

export const useUi = () => useStore(ui);
export const updateUi = (change: Partial<ReturnType<typeof ui.get>>) =>
  ui.set((value) => ({ ...value, ...change }));

let timer: ReturnType<typeof setTimeout> | undefined;
/** Says something for a few seconds at the bottom of the page. */
export function notify(notice: string) {
  clearTimeout(timer);
  updateUi({ notice });
  timer = setTimeout(() => updateUi({ notice: null }), 6000);
}

/** The video that shortcuts act on: the last one played, or the newest one on screen. */
export const player = createStore<{ toggle(): void; comment(): void } | null>(
  null,
);
