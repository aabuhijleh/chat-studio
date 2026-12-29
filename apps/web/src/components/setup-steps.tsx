import type { Provider, SetupStep } from "@chat-studio/contracts";
import { ArrowUpRightIcon, CheckIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { call } from "~/session/api";
import { agents } from "~/session/studio";

import { CommandLine, Help } from "./agent-state";
import { CopyButton } from "./markdown";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Spinner } from "./ui/spinner";

type Phase = "done" | "now" | "later";

/** A page to sign in on, or null when it is not one a person should open. */
export function signInPage(url: string): URL | null {
  const page = URL.parse(url);
  return page?.protocol === "https:" ? page : null;
}

function Step({
  number,
  phase,
  title,
  children,
}: {
  number: number;
  phase: Phase;
  title: string;
  children?: ReactNode;
}) {
  return (
    <li
      aria-current={phase === "now" ? "step" : undefined}
      className="group/step relative flex gap-3 pb-5 last:pb-0"
    >
      <span
        aria-hidden="true"
        className="absolute start-3 top-7 bottom-1 w-px bg-border group-last/step:hidden"
      />
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums",
          phase === "done" && "bg-success/16 text-success-foreground",
          phase === "now" && "bg-foreground text-background",
          phase === "later" && "border text-muted-foreground",
        )}
      >
        {phase === "done" ? <CheckIcon className="size-3.5" /> : number}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p
          className={cn(
            "leading-6",
            phase === "now" ? "font-medium" : "text-muted-foreground",
          )}
        >
          {title}
          {phase === "done" && <span className="sr-only">, done</span>}
        </p>
        {phase === "now" && children}
      </div>
    </li>
  );
}

function Doing({ children }: { children: string }) {
  return (
    <p
      role="status"
      className="mt-1 flex min-w-0 items-center gap-2 text-muted-foreground"
    >
      <Spinner aria-hidden="true" role="presentation" size="sm" />
      <span className="truncate">{children}</span>
    </p>
  );
}

function Wrong({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="mt-1.5 rounded-lg bg-destructive/8 px-3 py-2 leading-relaxed text-pretty wrap-break-word text-destructive-foreground dark:bg-destructive/16"
    >
      <Help>{children}</Help>
    </p>
  );
}

function CodeForm({ onSend }: { onSend: (code: string) => void }) {
  const [code, setCode] = useState("");
  return (
    <form
      className="mt-2 flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (code.trim()) onSend(code);
      }}
    >
      <Input
        font="mono"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-label="Code"
        placeholder="Code from the page"
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      <Button type="submit" disabled={!code.trim()}>
        Finish
      </Button>
    </form>
  );
}

/**
 * The numbered steps that make one agent ready. The server knows how far they are, so this stays right after a reload.
 *
 *   Install ──▶ Sign in ──▶ Paste the code, only when the page shows one
 */
export function SetupSteps({ agent }: { agent: Provider }) {
  const { id, name, setup, state } = agent;
  const [problem, setProblem] = useState<string | null>(null);
  /** The page the person went to, so the next step can follow. */
  const [opened, setOpened] = useState<string | null>(null);
  const [lastPage, setLastPage] = useState<SetupStep | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const ask = (work: Promise<unknown>) => {
    setProblem(null);
    work.catch((error: Error) => setProblem(error.message));
  };
  const install = () => ask(call("agents.install", { id }));
  const signIn = () => ask(call("agents.signIn", { id }));

  // The button that opened this is gone, so focus goes on here.
  useEffect(() => list.current?.focus(), []);
  // Gets the page ready. It opens when the person asks for it.
  const waits = state === "signedOut" && setup === null;
  useEffect(() => {
    if (waits)
      call("agents.signIn", { id }).catch((error: Error) =>
        setProblem(error.message),
      );
  }, [waits, id]);
  if (setup?.at === "browser" && setup !== lastPage) setLastPage(setup);

  const failed = setup?.at === "failed" ? setup : null;
  const installing =
    setup?.at === "installing" ||
    failed?.during === "install" ||
    state === "missing" ||
    state === "broken";
  const busy = setup?.at === "starting" || setup?.at === "checking";
  const page = setup?.at === "browser" ? signInPage(setup.url) : null;
  const wentThere = setup?.at === "browser" && opened === setup.url;
  const takesCode = lastPage?.at === "browser" && lastPage.takesCode;
  const pasting =
    takesCode && !installing && (wentThere || setup?.at === "checking");
  const wrong = problem ?? failed?.problem ?? null;
  const again = state === "broken";

  return (
    <ol
      ref={list}
      tabIndex={-1}
      aria-label={`Set up ${name}`}
      className="outline-none"
    >
      <Step
        number={1}
        phase={installing ? "now" : "done"}
        title={
          !installing
            ? "Installed"
            : again
              ? `Install ${name} again`
              : "Install"
        }
      >
        {setup?.at === "installing" ? (
          <>
            <CommandLine>{agent.installs}</CommandLine>
            <div className="mt-2.5 font-mono text-xs">
              <Doing>{setup.said || "Starting the installer…"}</Doing>
            </div>
          </>
        ) : busy ? (
          <Doing>{`Looking for ${name}…`}</Doing>
        ) : (
          <>
            {again && !wrong && agent.problem ? (
              <Wrong>{agent.problem}</Wrong>
            ) : (
              <p className="text-muted-foreground">
                This command runs on your computer.
              </p>
            )}
            <CommandLine>{agent.installs}</CommandLine>
            {wrong && <Wrong>{wrong}</Wrong>}
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={install}>
                {wrong ? "Try again" : `Install ${name}`}
              </Button>
              {again && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void agents.load(true)}
                >
                  Look again
                </Button>
              )}
            </div>
          </>
        )}
      </Step>
      <Step
        number={2}
        phase={installing ? "later" : pasting ? "done" : "now"}
        title="Sign in"
      >
        {wrong ? (
          <>
            <Wrong>{wrong}</Wrong>
            <Button size="sm" className="mt-3" onClick={signIn}>
              Try again
            </Button>
          </>
        ) : setup?.at !== "browser" ? (
          <Doing>
            {setup?.at === "checking"
              ? "Checking your sign-in…"
              : "Getting the sign-in page…"}
          </Doing>
        ) : !page ? (
          <Wrong>{`${name} gave an address that is not safe to open. Cancel, then try again.`}</Wrong>
        ) : (
          <>
            {wentThere ? (
              <Doing>Waiting for you to finish on that page…</Doing>
            ) : (
              <p className="text-pretty text-muted-foreground">
                {takesCode
                  ? "Sign in on this page. It then shows a code."
                  : "Sign in on this page. It tells Chat Studio when you are done."}
              </p>
            )}
            <div className="mt-3 flex items-center gap-1">
              <Button
                size="sm"
                variant={wentThere ? "outline" : "default"}
                onClick={() => setOpened(setup.url)}
                render={
                  <a
                    href={page.href}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              >
                Open {page.host}
                {wentThere && " again"}
                <ArrowUpRightIcon />
              </Button>
              <CopyButton text={() => page.href} label="Copy the link" />
            </div>
          </>
        )}
      </Step>
      {takesCode && (
        <Step
          number={3}
          phase={pasting ? "now" : "later"}
          title="Paste the code"
        >
          {setup?.at === "checking" ? (
            <Doing>Checking the code…</Doing>
          ) : (
            <>
              <CodeForm
                onSend={(code) => ask(call("agents.code", { id, code }))}
              />
              {wrong && <Wrong>{wrong}</Wrong>}
              {page && (
                <p className="mt-2 text-muted-foreground">
                  No code?{" "}
                  <a
                    href={page.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-foreground underline underline-offset-2"
                  >
                    Open {page.host} again
                  </a>
                </p>
              )}
            </>
          )}
        </Step>
      )}
    </ol>
  );
}
