import type { Need, Provider } from "@chat-studio/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeftIcon, FilmIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { call } from "~/session/api";
import { agents, needs } from "~/session/studio";
import { updateSettings, useSetting } from "~/settings";
import { notify } from "~/ui";

import { HowToGet, LogoTile, ReadyMark, stateOf } from "./agent-state";
import { AgentLogo, ChromeLogo } from "./logos";
import { SetupSteps } from "./setup-steps";
import { Logo } from "./sidebar";
import { Button } from "./ui/button";

/** Its name on the left and its rows on the right, or one above the other on a narrow page. */
function Band({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="grid gap-x-8 border-t py-3 sm:grid-cols-[6.5rem_minmax(0,1fr)]"
    >
      <h2 className="py-2 text-sm text-muted-foreground sm:leading-10">
        {title}
      </h2>
      <div className="min-w-0 divide-y divide-border/60">{children}</div>
    </section>
  );
}

function AgentRow({
  agent,
  open,
  first,
  onOpen,
  onCancel,
}: {
  agent: Provider;
  open: boolean;
  /** Nothing is ready yet and this is the one to begin with. */
  first: boolean;
  onOpen: () => void;
  onCancel: () => void;
}) {
  const { id, name, state, setup } = agent;
  return (
    <div className="py-2">
      <div className="flex min-h-12 items-center gap-3">
        <LogoTile>
          <AgentLogo id={id} />
        </LogoTile>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">{name}</h3>
          <p className="text-sm text-pretty text-muted-foreground">
            {state === "ready"
              ? `${agent.models.length} ${agent.models.length === 1 ? "model" : "models"}`
              : stateOf(agent)}
          </p>
        </div>
        {state === "ready" ? (
          <ReadyMark />
        ) : open ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Cancel setting up ${name}`}
            onClick={onCancel}
          >
            Cancel
          </Button>
        ) : (
          <Button
            id={`set-up-${id}`}
            size="sm"
            variant={first ? "default" : "outline"}
            aria-label={`${setup ? "Continue with" : "Set up"} ${name}`}
            onClick={onOpen}
          >
            {setup ? "Continue" : "Set up"}
          </Button>
        )}
      </div>
      {open && state !== "ready" && (
        <div className="mt-2 mb-2 rounded-xl border bg-card/60 p-4 sm:ms-13">
          <SetupSteps agent={agent} />
        </div>
      )}
    </div>
  );
}

const USES: Record<Need["id"], string> = {
  chrome: "Shows your app, so the agent can use and film it",
  ffmpeg: "Turns what was filmed into a video",
};

function NeedRow({ need }: { need: Need }) {
  return (
    <div className="py-2 text-sm">
      <div className="flex min-h-12 items-center gap-3">
        <LogoTile>
          {need.id === "chrome" ? (
            <ChromeLogo aria-hidden="true" />
          ) : (
            <FilmIcon aria-hidden="true" className="text-success-foreground" />
          )}
        </LogoTile>
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">{need.name}</h3>
          <p className="text-pretty text-muted-foreground">{USES[need.id]}</p>
        </div>
        {need.found ? (
          <ReadyMark>Found</ReadyMark>
        ) : (
          <span className="text-warning-foreground">Not found</span>
        )}
      </div>
      {!need.found && (
        <div className="mt-1 mb-2 sm:ms-13">
          <HowToGet>{need.help}</HowToGet>
        </div>
      )}
    </div>
  );
}

/** The first page a person sees. It makes one agent ready, and says what else is missing. */
export function Welcome({ first }: { first?: string | undefined }) {
  const navigate = useNavigate();
  const { history } = useRouter();
  const known = agents.use();
  const wanted = needs.use();
  const [open, setOpen] = useState(first ?? null);
  // Someone who has been here before came from another page, and may want to go back.
  const [returning] = useState(useSetting("welcomed"));
  const start = useRef<HTMLButtonElement>(null);
  const ready = known?.some(({ state }) => state === "ready") ?? false;
  const done = known?.find(({ id }) => id === open)?.state === "ready";

  // A sign-in or an install may have happened in another window.
  useEffect(() => {
    const look = () => {
      void agents.load(true);
      void needs.load();
    };
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, []);
  useEffect(() => {
    if (!done) return;
    setOpen(null);
    start.current?.focus();
  }, [done]);

  const leave = () => {
    updateSettings({ welcomed: true });
    void navigate({ to: "/new" });
  };
  const cancel = (id: string) => {
    setOpen(null);
    call("agents.cancel", { id }).catch((error: Error) =>
      notify(error.message),
    );
    requestAnimationFrame(() =>
      document.getElementById(`set-up-${id}`)?.focus(),
    );
  };
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col px-5 pt-14 pb-8 sm:px-8 sm:pt-[12vh]">
        {returning && (
          <Button
            variant="ghost-muted"
            size="sm"
            className="absolute start-3 top-3"
            onClick={() =>
              history.canGoBack() ? history.back() : void navigate({ to: "/" })
            }
          >
            <ArrowLeftIcon />
            Back
          </Button>
        )}
        <Logo className="size-11" />
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-balance">
          Welcome to Chat Studio.{" "}
          <span className="text-muted-foreground">
            {ready ? "You are ready to start." : "Set up an agent to start."}
          </span>
        </h1>
        <p className="mt-2 mb-8 max-w-lg text-sm leading-relaxed text-pretty text-muted-foreground">
          An agent uses your app, films it and makes the video. It runs on your
          computer, with your own account. One is enough.
        </p>
        <Band title="Agents">
          {known?.map((agent) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              open={open === agent.id}
              first={!ready && open === null && agent.id === known[0]?.id}
              onOpen={() => setOpen(agent.id)}
              onCancel={() => cancel(agent.id)}
            />
          )) ?? <p className="py-4 text-sm text-muted-foreground">Looking…</p>}
        </Band>
        <Band title="Programs">
          {wanted?.map((need) => <NeedRow key={need.id} need={need} />) ?? (
            <p className="py-4 text-sm text-muted-foreground">Looking…</p>
          )}
        </Band>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-5">
          <p className="me-auto text-sm text-muted-foreground max-sm:mb-2 max-sm:w-full">
            You can come back here from Settings.
          </p>
          <Button variant="ghost-muted" onClick={leave}>
            Skip for now
          </Button>
          <Button ref={start} disabled={!ready} onClick={leave}>
            Start
          </Button>
        </div>
      </div>
    </main>
  );
}
