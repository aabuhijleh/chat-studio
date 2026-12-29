import type { TurnView } from "@chat-studio/contracts";

import { cn } from "~/lib/utils";

export function TurnDot({ tone }: { tone: TurnView["tone"] }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full",
        tone === "working" && "animate-status-pulse bg-info",
        tone === "needs-you" && "bg-warning",
        tone === "ready" && "bg-success",
        tone === "quiet" && "bg-foreground/25",
      )}
    />
  );
}
