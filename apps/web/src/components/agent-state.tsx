import type { Provider } from "@chat-studio/contracts";
import { Link } from "@tanstack/react-router";
import { CheckIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { AgentLogo } from "./logos";
import { CopyButton } from "./markdown";
import { TurnDot } from "./turn-dot";
import { Button } from "./ui/button";

const STATES: Record<Provider["state"], string> = {
  ready: "Ready",
  missing: "Not installed",
  signedOut: "Not signed in",
  broken: "Installed, but it does not answer",
};

/** One line on how an agent is, also while it is being set up. */
export function stateOf({ state, setup, models }: Provider): string {
  if (state === "ready")
    return `Ready, with ${models.length} ${models.length === 1 ? "model" : "models"}`;
  switch (setup?.at) {
    case "installing":
      return "Installing…";
    case "starting":
    case "checking":
      return "Checking…";
    case "browser":
      return "Waits for you to sign in";
    case "failed":
      return setup.during === "install"
        ? "The install stopped"
        : "The sign-in stopped";
    default:
      return STATES[state];
  }
}

export function ReadyMark({ children = "Ready" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-success-foreground">
      <CheckIcon className="size-4" />
      {children}
    </span>
  );
}

/** A logo on a small tile, so marks of any shape line up. */
export function LogoTile({ children }: { children: ReactNode }) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-foreground/[0.03] [&>svg]:size-5">
      {children}
    </span>
  );
}

/** Opens the welcome page at the steps for this agent. */
export function SetUpLink({
  agent,
  variant = "outline",
  size = "sm",
  onClick,
}: {
  agent?: Provider;
  variant?: "default" | "outline";
  size?: "xs" | "sm";
  onClick?: () => void;
}) {
  return (
    <Button
      variant={variant}
      size={size}
      onClick={onClick}
      render={
        <Link
          to="/welcome"
          search={agent ? { agent: agent.id } : {}}
          aria-label={agent ? `Set up ${agent.name}` : "Set up an agent"}
        />
      }
    >
      Set up
    </Button>
  );
}

/** The server's advice, with its “commands” ready to copy and its addresses ready to open. */
export function Help({ children }: { children: string }) {
  return children.split(/(“[^”]+”|https:\/\/[^\s,]*[^\s,.])/).map((part, at) =>
    part.startsWith("“") ? (
      <span
        key={at}
        className="inline-flex items-center rounded-md border bg-code ps-1.5 align-middle"
      >
        <code className="font-mono text-xs text-foreground">
          {part.slice(1, -1)}
        </code>
        <CopyButton
          text={() => part.slice(1, -1)}
          label={`Copy ${part.slice(1, -1)}`}
        />
      </span>
    ) : part.startsWith("https:") ? (
      <a
        key={at}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="text-foreground underline underline-offset-2"
      >
        {part.slice(8)}
      </a>
    ) : (
      <Fragment key={at}>{part}</Fragment>
    ),
  );
}

export function CommandLine({ children }: { children: string }) {
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border bg-code py-1 ps-3 pe-1.5">
      <code className="min-w-0 flex-1 py-1 font-mono text-[0.8125rem] wrap-break-word">
        <span aria-hidden="true" className="me-2 text-muted-foreground">
          $
        </span>
        {/* It wraps between words only, or a name such as claude-code looks like two. */}
        {children.split(/( )/).map((word, at) =>
          word === " " ? (
            word
          ) : (
            <span key={at} className="inline-block max-w-full">
              {word}
            </span>
          ),
        )}
      </code>
      <CopyButton text={() => children} label="Copy the command" />
    </div>
  );
}

/** How to get a program, with its command on a line of its own. */
export function HowToGet({ children }: { children: string }) {
  const command = /“([^”]+)”/.exec(children)?.[1];
  return (
    <>
      <p className="text-pretty text-muted-foreground">
        {command ? (
          children.replace(`“${command}”`, "this command")
        ) : (
          <Help>{children}</Help>
        )}
      </p>
      {command && <CommandLine>{command}</CommandLine>}
    </>
  );
}

/** Stands on the message box when nobody would answer a message. */
export function NoAgentBar({ agent }: { agent?: Provider }) {
  return (
    <div
      role="status"
      className="mx-4 -mb-3 flex min-h-13 items-center gap-2.5 rounded-t-xl border border-b-0 bg-muted px-3 pt-1.5 pb-4 text-sm"
    >
      {agent ? (
        <AgentLogo id={agent.id} className="size-4 shrink-0" />
      ) : (
        <TurnDot tone="needs-you" />
      )}
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">
          {agent ? `${agent.name} is not ready` : "No agent is ready"}
        </span>
        <span className="ms-2 text-muted-foreground">
          {agent ? stateOf(agent) : "Set one up first"}
        </span>
      </span>
      <SetUpLink agent={agent} variant="default" size="xs" />
    </div>
  );
}
