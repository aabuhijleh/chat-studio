import type { AgentChoice, Model, Provider } from "@chat-studio/contracts";
import { Combobox } from "@base-ui/react/combobox";
import { Toolbar } from "@base-ui/react/toolbar";
import { CheckIcon, SearchIcon } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { agents } from "~/session/studio";
import { useSetting } from "~/settings";

import { SetUpLink, stateOf } from "./agent-state";
import { AgentLogo } from "./logos";
import { Tip } from "./tip";
import { Popover, PopoverPopup, PopoverTrigger } from "./ui/popover";
import { SelectButton } from "./ui/select";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";

const USUAL = "usual";
/** What the list can take before it scrolls. */
const MOST_ROWS = 6;

/** The first of these that can work: what you picked, what you saved, the first agent that is ready. */
export function useDefaultAgent(picked?: AgentChoice): AgentChoice | null {
  const saved = useSetting("agent");
  const ready = agents.use()?.filter(({ state }) => state === "ready") ?? [];
  for (const choice of [picked, saved])
    if (choice && ready.some(({ id }) => id === choice.provider)) return choice;
  const first = ready.find(({ models }) => models.length > 0);
  return first
    ? { provider: first.id, model: first.models[0]!.id, effort: null }
    : null;
}

const effortName = (effort: string) =>
  effort === "xhigh"
    ? "Extra high"
    : effort.charAt(0).toUpperCase() + effort.slice(1);

const keyOf = (provider: string, model: string) => `${provider}/${model}`;

/** Every agent by its logo. One that is not ready is dimmed, and still opens to say why. */
function Rail({
  known,
  shown,
  onShow,
  onLeave,
}: {
  known: readonly Provider[];
  shown: string | null;
  onShow: (id: string) => void;
  /** Goes back to the search field. */
  onLeave: () => void;
}) {
  return (
    <Toolbar.Root
      aria-label="Agents"
      orientation="vertical"
      className="flex w-13 shrink-0 flex-col gap-1 overflow-y-auto border-e border-border/70 bg-foreground/[0.02] p-2"
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") onLeave();
      }}
    >
      {known.map((agent) => (
        <Tip
          key={agent.id}
          side="left"
          label={
            agent.state === "ready"
              ? agent.name
              : `${agent.name}: ${stateOf(agent).toLowerCase()}`
          }
        >
          <Toolbar.Button
            aria-label={
              agent.state === "ready"
                ? agent.name
                : `${agent.name}, ${stateOf(agent).toLowerCase()}`
            }
            aria-pressed={agent.id === shown}
            onFocus={() => onShow(agent.id)}
            onClick={() => {
              onShow(agent.id);
              if (agent.state === "ready") onLeave();
            }}
            className="relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none transition-colors before:absolute before:inset-y-2 before:-start-2 before:w-0.75 before:rounded-e-full hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-foreground/10 aria-pressed:before:bg-primary"
          >
            <AgentLogo
              id={agent.id}
              className={cn(
                "size-5",
                agent.state !== "ready" && "opacity-40 grayscale",
              )}
            />
          </Toolbar.Button>
        </Tip>
      ))}
    </Toolbar.Root>
  );
}

function ModelRow({
  agent,
  model,
  chosen,
}: {
  agent: Provider;
  model: Model;
  chosen: boolean;
}) {
  return (
    <Combobox.Item
      value={keyOf(agent.id, model.id)}
      className="group/row flex h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 outline-none data-highlighted:bg-foreground/[0.07]"
    >
      <AgentLogo id={agent.id} className="size-4.5 shrink-0 text-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm leading-5 font-medium">
          {model.name}
        </span>
        {model.detail && (
          <span className="block truncate text-xs text-muted-foreground group-data-highlighted/row:text-foreground/75">
            {model.detail}
          </span>
        )}
      </span>
      {chosen && <CheckIcon aria-hidden="true" className="size-4 shrink-0" />}
    </Combobox.Item>
  );
}

function Efforts({
  model,
  value,
  onChange,
}: {
  model: Model;
  value: string | null;
  onChange: (effort: string | null) => void;
}) {
  const levels = [USUAL, ...model.efforts];
  return (
    <div className="shrink-0 border-t border-border/70 px-3 pt-2.5 pb-3">
      <div className="mb-2 flex items-baseline justify-between gap-3 text-xs">
        <span className="font-medium">Effort</span>
        <span className="truncate text-muted-foreground">{model.name}</span>
      </div>
      <ToggleGroup
        aria-label="Effort"
        value={[value ?? USUAL]}
        onValueChange={([next]) =>
          next && onChange(next === USUAL ? null : String(next))
        }
        className={cn(
          "w-full",
          // Too many for one line, so they stand in two even ones.
          levels.length > 7 && "grid grid-cols-4",
          levels.length > 5 && "max-[26rem]:grid max-[26rem]:grid-cols-4",
        )}
      >
        {levels.map((level) => (
          <ToggleGroupItem
            key={level}
            value={level}
            className="flex-auto px-1.5"
          >
            {level === USUAL ? "Default" : effortName(level)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

function PickerBody({
  known,
  value,
  locked,
  onChange,
  onClose,
}: {
  known: readonly Provider[];
  value: AgentChoice;
  locked: boolean;
  onChange: (choice: AgentChoice) => void;
  onClose: () => void;
}) {
  const search = useRef<HTMLInputElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(value.provider);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const agent = known.find(({ id }) => id === shown);
  const chosen = known
    .find(({ id }) => id === value.provider)
    ?.models.find(({ id }) => id === value.model);
  // Typing looks through every agent, so you need not know who makes a model.
  const groups = known
    .filter(({ id, state }) =>
      words.length > 0 ? state === "ready" : id === shown,
    )
    .map((agent) => ({
      agent,
      models: agent.models.filter(({ id, name, detail }) => {
        const text = `${agent.name} ${id} ${name} ${detail}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter(({ models }) => models.length > 0);
  const rows = Math.min(
    MOST_ROWS,
    Math.max(3, ...known.map(({ models }) => models.length)),
  );
  const focusSearch = () => search.current?.focus();
  const pick = (key: string | null) => {
    for (const { agent, models } of groups)
      for (const { id, efforts } of models)
        if (keyOf(agent.id, id) === key)
          onChange({
            provider: agent.id,
            model: id,
            effort:
              value.effort && efforts.includes(value.effort)
                ? value.effort
                : null,
          });
    onClose();
  };
  /** Letters always search. Without this they would also be the app's shortcuts. */
  const typeAnywhere = (event: KeyboardEvent) => {
    if (event.key.length !== 1 || event.metaKey || event.ctrlKey) return;
    event.stopPropagation();
    if (event.key !== " " && event.target !== search.current) focusSearch();
  };
  return (
    <div
      className="flex max-h-(--available-height) flex-col"
      onKeyDown={typeAnywhere}
    >
      <div
        className="flex min-h-0"
        // The same height for every agent, so nothing jumps when you look at another one.
        style={{ height: `${rows * 2.75 + 5.5}rem` }}
      >
        {!locked && known.length > 1 && (
          <div ref={rail} className="flex">
            <Rail
              known={known}
              shown={words.length > 0 ? null : shown}
              onShow={(id) => {
                setQuery("");
                setShown(id);
              }}
              onLeave={focusSearch}
            />
          </div>
        )}
        <Combobox.Root
          inline
          open
          autoHighlight
          items={groups.flatMap(({ agent, models }) =>
            models.map(({ id }) => keyOf(agent.id, id)),
          )}
          filter={null}
          inputValue={query}
          onInputValueChange={(next, { reason }) =>
            reason === "input-change" && setQuery(next)
          }
          value={keyOf(value.provider, value.model)}
          onValueChange={pick}
        >
          <div className="flex min-w-0 flex-1 flex-col">
            <label className="flex h-11 shrink-0 cursor-text items-center gap-2.5 border-b border-border/70 px-3.5">
              <SearchIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <Combobox.Input
                ref={search}
                data-picker-search
                aria-label="Search models"
                placeholder="Search models"
                className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-placeholder sm:text-sm"
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" || query) return;
                  rail.current
                    ?.querySelector<HTMLElement>('[aria-pressed="true"]')
                    ?.focus();
                }}
              />
            </label>
            {agent && agent.state !== "ready" && words.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-sm">
                <AgentLogo id={agent.id} className="mb-3 size-8" />
                <p className="font-medium">{agent.name}</p>
                <p className="mt-0.5 mb-4 text-pretty text-muted-foreground">
                  {stateOf(agent)}
                </p>
                <SetUpLink agent={agent} variant="default" onClick={onClose} />
              </div>
            )}
            <Combobox.List className="min-h-0 flex-1 scroll-py-1.5 overflow-y-auto overscroll-contain p-1.5 data-empty:flex-none data-empty:p-0">
              {groups.map(({ agent, models }) => (
                <Combobox.Group key={agent.id} className="not-first:mt-1.5">
                  <Combobox.GroupLabel className="px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground">
                    {agent.name}
                  </Combobox.GroupLabel>
                  {models.map((model) => (
                    <ModelRow
                      key={model.id}
                      agent={agent}
                      model={model}
                      chosen={
                        agent.id === value.provider && model.id === value.model
                      }
                    />
                  ))}
                </Combobox.Group>
              ))}
            </Combobox.List>
            <Combobox.Empty className="flex flex-1 items-center justify-center px-6 pb-8 text-center text-sm text-muted-foreground empty:hidden">
              {words.length > 0 && `Nothing matches “${query}”`}
            </Combobox.Empty>
          </div>
        </Combobox.Root>
      </div>
      {chosen && chosen.efforts.length > 0 && (
        <Efforts
          model={chosen}
          value={value.effort}
          onChange={(effort) => onChange({ ...value, effort })}
        />
      )}
    </div>
  );
}

/** Agent, model and effort in one place. All of it comes from the agents, and what a model lacks is not shown. */
export function AgentPicker({
  value,
  wide = false,
  locked = false,
  onChange,
}: {
  value: AgentChoice | null;
  wide?: boolean;
  /** The chat works, so it stays with its agent. */
  locked?: boolean;
  onChange: (choice: AgentChoice) => void;
}) {
  const known = agents.use();
  const [open, setOpen] = useState(false);
  if (!value || !known) return null;
  const own = known.filter(({ id }) => id === value.provider);
  const model = own[0]?.models.find(({ id }) => id === value.model);
  const name = model?.name ?? value.model;
  const effort = value.effort && effortName(value.effort);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Model: ${name}${effort ? ` ${effort} effort` : ""}`}
        render={
          <SelectButton
            variant={wide ? "default" : "ghost"}
            size={wide ? "default" : "xs"}
            className={wide ? "w-72" : "min-w-0 shrink"}
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          <AgentLogo
            id={value.provider}
            className={cn("text-foreground!", wide ? "size-4" : "size-3.5")}
          />
          <span className="truncate text-foreground">{name}</span>{" "}
          {effort && (
            <span
              className={cn(
                "shrink-0 text-foreground/75",
                !wide && "max-sm:hidden",
              )}
            >
              {effort}
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        aria-label="Choose a model"
        side={wide ? "bottom" : "top"}
        align={wide ? "end" : "start"}
        sideOffset={6}
        initialFocus={() =>
          document.querySelector<HTMLElement>("[data-picker-search]")
        }
        className="w-108"
      >
        <PickerBody
          known={locked ? own : known}
          value={value}
          locked={locked}
          onChange={onChange}
          onClose={() => setOpen(false)}
        />
      </PopoverPopup>
    </Popover>
  );
}
