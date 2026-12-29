import { turnOf } from "@chat-studio/contracts";
import { Maximize2Icon } from "lucide-react";

import { useOpen } from "~/session/studio";
import { updateUi, useUi } from "~/ui";

import { WindowView } from "./window-view";

/** While the windows are hidden and the agent works, the active one stays in view in the corner. */
export function useMiniPreview() {
  const { windows: panel } = useUi();
  const active = useOpen(
    ({ windows }) => windows.find((window) => window.active) ?? null,
  );
  const busy = useOpen(({ chat }) => chat !== null && turnOf(chat) !== "yours");
  return !panel && busy ? active : null;
}

export function MiniPreview() {
  const window = useMiniPreview();
  if (!window) return null;
  return (
    <button
      type="button"
      aria-label={`Show windows. The agent is in ${window.title}`}
      onClick={() => updateUi({ windows: true })}
      className="group/mini absolute end-4 bottom-3 z-20 w-60 cursor-pointer overflow-hidden rounded-xl border bg-card text-start shadow-xl outline-none transition-transform hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-ring max-sm:w-40"
    >
      <span className="flex h-7 items-center gap-1.5 px-2.5 text-xs">
        <span className="size-1.5 shrink-0 animate-status-pulse rounded-full bg-info" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {window.title}
        </span>
        <Maximize2Icon className="size-3 shrink-0 text-muted-foreground" />
      </span>
      <span className="pointer-events-none block aspect-[16/10]">
        <WindowView window={window} />
      </span>
    </button>
  );
}
