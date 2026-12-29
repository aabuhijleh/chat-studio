import { useSyncExternalStore } from "react";

/** One timer for everything that shows time, and none when nothing does. */
function clock(every: number) {
  let now = Date.now();
  let timer: ReturnType<typeof setInterval> | undefined;
  const listeners = new Set<() => void>();
  const tick = () => {
    if (document.hidden) return;
    now = Date.now();
    for (const listener of listeners) listener();
  };
  // Both functions stay the same between renders. The time moves only with the timer:
  // moving it while someone subscribes would draw the page again and again without end.
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1) {
      timer = setInterval(tick, every);
      if (Date.now() - now > every) queueMicrotask(tick);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) clearInterval(timer);
    };
  };
  const read = () => now;
  return () => useSyncExternalStore(subscribe, read);
}

export const useSecond = clock(1000);
/** Keeps “5m ago” honest while nothing else on the page changes. */
export const useHalfMinute = clock(30_000);
