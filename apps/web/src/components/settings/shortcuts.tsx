import {
  type AppHotkeyId,
  useAppHotkeyList,
  useCustomHotkeys,
  useFormatForDisplay,
  useHotkeyRecorder,
} from "@tanstack/react-hotkeys";
import { SearchIcon, Undo2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { groupOf } from "~/hotkeys";

import { Keys, Tip } from "../tip";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Kbd } from "../ui/kbd";
import { Section } from "./parts";

function ShortcutRow({
  id,
  name,
  custom,
}: {
  id: AppHotkeyId;
  name: string;
  custom: boolean;
}) {
  const { setCustomHotkey, resetCustomHotkey, findConflicts } =
    useCustomHotkeys();
  const format = useFormatForDisplay();
  const [problem, setProblem] = useState<string | null>(null);
  const recorder = useHotkeyRecorder({
    onRecord: (hotkey) => {
      const [taken] = findConflicts(id, hotkey);
      if (taken) {
        setProblem(
          `${format(hotkey)} already does “${taken.meta?.name}”. Choose other keys.`,
        );
        return;
      }
      setProblem(null);
      setCustomHotkey(id, hotkey);
    },
    onClear: () => setCustomHotkey(id, null),
    cancelOnBlur: true,
  });
  return (
    <div className="px-4 py-1.5">
      <div className="flex min-h-8 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
        {custom && !recorder.isRecording && (
          <Tip label="Back to default">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={`Reset ${name}`}
              onClick={() => resetCustomHotkey(id)}
            >
              <Undo2Icon />
            </Button>
          </Tip>
        )}
        <Button
          variant={recorder.isRecording ? "outline" : "ghost"}
          size="sm"
          className="min-w-24 justify-end"
          onClick={() => {
            setProblem(null);
            if (recorder.isRecording) recorder.cancelRecording();
            else recorder.startRecording();
          }}
        >
          {recorder.isRecording ? (
            <>
              Press the new keys
              <Kbd>Esc</Kbd>
            </>
          ) : (
            <>
              <span className="sr-only">Change keys for {name}, now </span>
              <ShortcutKeys id={id} />
            </>
          )}
        </Button>
      </div>
      {problem && (
        <p
          role="alert"
          className="pb-1.5 text-end text-sm text-error-foreground"
        >
          {problem}
        </p>
      )}
    </div>
  );
}

function ShortcutKeys({ id }: { id: AppHotkeyId }) {
  const item = useAppHotkeyList().find(({ appHotkey }) => appHotkey.id === id);
  return item?.appHotkey.hotkey ? (
    <Keys id={id} />
  ) : (
    <span className="text-muted-foreground">Not set</span>
  );
}

export function ShortcutSettings() {
  const list = useAppHotkeyList();
  const { resetCustomHotkeys } = useCustomHotkeys();
  const [query, setQuery] = useState("");
  const wanted = list.filter(({ appHotkey }) =>
    (appHotkey.meta?.name ?? "")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const groups = Map.groupBy(wanted, ({ appHotkey }) => groupOf(appHotkey.id));
  return (
    <>
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute start-3 top-2 z-10 size-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a shortcut"
            aria-label="Find a shortcut"
            className="[&_input]:ps-9"
          />
        </div>
        {list.some(({ isCustom }) => isCustom) && (
          <Button variant="outline" onClick={resetCustomHotkeys}>
            <XIcon />
            Reset all
          </Button>
        )}
      </div>
      {[...groups].map(([title, items]) => (
        <Section key={title} title={title}>
          {items.map(({ appHotkey, isCustom }) => (
            <ShortcutRow
              key={appHotkey.id}
              id={appHotkey.id}
              name={appHotkey.meta?.name ?? appHotkey.id}
              custom={isCustom}
            />
          ))}
        </Section>
      ))}
      {wanted.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No shortcut matches “{query}”.
        </p>
      )}
    </>
  );
}
