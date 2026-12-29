import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { cn } from "~/lib/utils";
import { renderClosingPositioner } from "./closing-positioner";
import {
  OpenPopupRegistration,
  PopupActionsProvider,
  usePopupActionsRef,
} from "./open-popups";
import { usePortalContainer } from "./portal-container";

function Popover(props: PopoverPrimitive.Root.Props) {
  const actionsRef = usePopupActionsRef(props.actionsRef);
  return (
    <PopupActionsProvider value={actionsRef}>
      <PopoverPrimitive.Root {...props} actionsRef={actionsRef} />
    </PopupActionsProvider>
  );
}

function PopoverTrigger(props: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverPopup({
  className,
  side = "bottom",
  align = "center",
  sideOffset = 4,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<PopoverPrimitive.Positioner.Props, "side" | "align" | "sideOffset">) {
  return (
    <PopoverPrimitive.Portal container={usePortalContainer()}>
      <OpenPopupRegistration />
      <PopoverPrimitive.Positioner
        align={align}
        className="z-[130] data-anchor-hidden:pointer-events-none data-anchor-hidden:opacity-0"
        collisionPadding={12}
        data-slot="popover-positioner"
        render={renderClosingPositioner}
        side={side}
        sideOffset={sideOffset}
      >
        <PopoverPrimitive.Popup
          className={cn(
            "dropdown-glass relative max-h-(--available-height) max-w-(--available-width) origin-(--transform-origin) overflow-hidden rounded-xl text-popover-foreground shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] outline-none transition-[scale,opacity] duration-150 data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]",
            className,
          )}
          data-slot="popover-popup"
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverPopup, PopoverTrigger };
