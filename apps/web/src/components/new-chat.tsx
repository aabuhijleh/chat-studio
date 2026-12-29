import { mentionsIn } from "@chat-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AppWindowIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";

import { agents, editDraft, startChat, useDraft } from "~/session/studio";

import { AgentPicker, useDefaultAgent } from "./agent-picker";
import { NoAgentBar } from "./agent-state";
import { Composer, DropOverlay, focusComposer, useFileDrop } from "./composer";
import { SidebarToggle } from "./sidebar";
import { Button } from "./ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { useProject, WorktreeSelect } from "./worktree-picker";

const SOURCES = {
  app: "Record an app",
  drawn: "Animate from scratch",
} as const;
type Source = keyof typeof SOURCES;

/** Says it in words, so any agent understands it. */
const DRAWN = "Draw this from scratch as an animation. Do not record an app.";

const IDEAS: { source: Source; text: string }[] = [
  { source: "app", text: "Show how to do the main thing in @" },
  {
    source: "app",
    text: "Make two videos: the whole flow, and a short clip of the search",
  },
  { source: "drawn", text: "Animate our launch line: every number, traced" },
];

const LOOP = [
  [
    "You ask",
    "Say what the video should show. Add files, screenshots or a recording if they help.",
  ],
  [
    "The agent rehearses, then records",
    "You see each step in the app's real windows. Correct it or take over at any time.",
  ],
  [
    "You reply",
    "The video plays in the chat. Say what to change and only that part is redone.",
  ],
];

export function NewChat() {
  const navigate = useNavigate();
  const drop = useFileDrop("new");
  const [source, setSource] = useState<Source>("app");
  const draft = useDraft("new");
  const agent = useDefaultAgent(draft.agent);
  const nobody = agents.use() !== null && agent === null;
  const project = useProject(mentionsIn(draft.text)[0] ?? null);
  // The checkout around the path you mention, unless you pick another one.
  const mentioned = mentionsIn(draft.text)[0];
  const around =
    project?.worktrees.find(
      ({ path, main }) => !main && mentioned?.startsWith(path),
    ) ?? project?.worktrees.find(({ main }) => main);
  const worktree = project?.worktrees.some(
    ({ path }) => path === draft.worktree,
  )
    ? draft.worktree
    : around?.path;
  return (
    <main
      className="relative flex h-full flex-col overflow-y-auto"
      {...drop.handlers}
    >
      <header className="flex h-(--workspace-topbar-height) shrink-0 items-center px-3">
        <SidebarToggle />
      </header>
      <div className="m-auto w-full max-w-[calc(var(--chat-content-max-width)+2.5rem)] px-5 pb-16">
        <h1 className="mb-6 text-center text-2xl font-semibold tracking-tight">
          What should the video show?
        </h1>
        <Composer
          draftId="new"
          placeholder="Describe the video, and paste or drop anything useful"
          banner={nobody && <NoAgentBar />}
          extra={
            <>
              <AgentPicker
                value={agent}
                onChange={(next) => editDraft("new", { agent: next })}
              />
              <Select
                value={source}
                onValueChange={(value) => value && setSource(value)}
                items={SOURCES}
              >
                <SelectTrigger
                  variant="ghost"
                  size="xs"
                  aria-label="What to make it from"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="app">{SOURCES.app}</SelectItem>
                  <SelectItem value="drawn">{SOURCES.drawn}</SelectItem>
                </SelectPopup>
              </Select>
              {project && project.worktrees.length > 1 && worktree && (
                <WorktreeSelect
                  project={project}
                  value={worktree}
                  onChange={(path) => editDraft("new", { worktree: path })}
                />
              )}
            </>
          }
          onSend={() =>
            void startChat("new", source === "drawn" ? DRAWN : "", agent).then(
              (chatId) => {
                if (chatId)
                  void navigate({ to: "/chat/$chatId", params: { chatId } });
              },
            )
          }
        />
        <div className="mt-3 flex flex-col items-start gap-0.5">
          {IDEAS.map((idea) => (
            <Button
              key={idea.text}
              variant="ghost-muted"
              size="sm-multiline"
              className="text-start"
              onClick={() => {
                setSource(idea.source);
                editDraft("new", { text: idea.text });
                focusComposer();
              }}
            >
              {idea.source === "app" ? <AppWindowIcon /> : <SparklesIcon />}
              {idea.text}
            </Button>
          ))}
        </div>
        <ol className="mt-12 grid gap-6 border-t pt-6 sm:grid-cols-3">
          {LOOP.map(([title, text], index) => (
            <li key={title} className="text-sm">
              <span className="font-medium">
                {index + 1}. {title}
              </span>
              <p className="mt-1 text-pretty text-muted-foreground">{text}</p>
            </li>
          ))}
        </ol>
      </div>
      {drop.over && <DropOverlay />}
    </main>
  );
}
