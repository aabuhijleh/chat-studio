import { type ReactNode, useEffect, useRef } from "react";
import {
  Panel,
  type PanelImperativeHandle,
  Separator,
} from "react-resizable-panels";

import { cn } from "~/lib/utils";

/** The line between two panels: a wide, easy target around a thin line. Arrow keys work too. */
export function Divider({
  direction = "column",
}: {
  direction?: "column" | "row";
}) {
  return (
    <Separator
      className={cn(
        "group/divider relative z-20 shrink-0 bg-border outline-none transition-colors hover:bg-primary/60 focus-visible:bg-primary data-[separator=active]:bg-primary",
        direction === "column" ? "w-px" : "h-px",
      )}
    />
  );
}

/** A panel that a shortcut, a button or a drag to its edge can close. */
export function ClosablePanel({
  id,
  open,
  onOpenChange,
  children,
  ...sizes
}: {
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  defaultSize: number | string;
  minSize: number;
  maxSize?: number | string;
  groupResizeBehavior?: "preserve-pixel-size";
}) {
  const panel = useRef<PanelImperativeHandle>(null);
  useEffect(() => {
    if (open) panel.current?.expand();
    else panel.current?.collapse();
  }, [open]);
  return (
    <Panel
      id={id}
      panelRef={panel}
      collapsible
      collapsedSize={0}
      {...sizes}
      onResize={(size, _id, before) => {
        const isOpen = size.inPixels > 0;
        if (before && isOpen !== before.inPixels > 0) onOpenChange(isOpen);
      }}
      className="min-w-0"
      inert={!open}
    >
      {children}
    </Panel>
  );
}
