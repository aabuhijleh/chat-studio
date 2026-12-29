import { useAppHotkeys, useFormatForDisplay } from "@tanstack/react-hotkeys";
import type { ReactElement, ReactNode } from "react";

import type { HotkeyId } from "~/hotkeys";

import { Kbd, KbdGroup } from "./ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

/** The keys bound to a shortcut right now, including any change made in Settings. */
export function Keys({ id, className }: { id: HotkeyId; className?: string }) {
  const { hotkey } = useAppHotkeys()[id];
  const format = useFormatForDisplay();
  if (!hotkey) return null;
  const keys = [format(hotkey, { parts: true })].flat(2);
  return (
    <KbdGroup className={className}>
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </KbdGroup>
  );
}

export function Tip({
  label,
  hotkey,
  side,
  children,
}: {
  label: ReactNode;
  hotkey?: HotkeyId;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipPopup side={side}>
        <span className="flex items-center gap-2">
          {label}
          {hotkey && <Keys id={hotkey} />}
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}
