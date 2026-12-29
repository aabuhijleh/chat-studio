import { useLocation } from "@tanstack/react-router";
import { Undo2Icon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import {
  DEFAULT_SETTINGS,
  type Settings,
  updateSettings,
  useSettings,
} from "~/settings";

import { Tip } from "../tip";
import { Button } from "../ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Slider } from "../ui/slider";
import { Switch } from "../ui/switch";
import { type SettingId, SETTINGS } from "./catalog";

export function Section({
  title,
  note,
  action,
  children,
}: {
  title: string;
  note?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3 px-1">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {note && (
            <p className="mt-0.5 text-sm text-muted-foreground">{note}</p>
          )}
        </div>
        {action}
      </div>
      <div className="rounded-xl border border-border/60 bg-card/40 shadow-xs/5 *:not-first:border-t *:not-first:border-border/50">
        {children}
      </div>
    </section>
  );
}

/** A title on the left, its control on the right. Arriving from search marks the row for a moment. */
export function Row({
  id,
  control,
  reset,
  children,
}: {
  id: SettingId;
  control?: ReactNode;
  reset?: () => void;
  children?: ReactNode;
}) {
  const { title, detail } = SETTINGS[id];
  const target = useLocation({ select: (location) => location.hash === id });
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (target) row.current?.scrollIntoView({ block: "center" });
  }, [target]);
  return (
    <div
      ref={row}
      id={id}
      className={cn(
        "px-4 py-3.5 first:rounded-t-xl last:rounded-b-xl",
        target && "settings-target-pulse",
      )}
    >
      <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="min-w-48 flex-1">
          <div className="flex h-5 items-center gap-1 text-sm font-medium">
            {title}
            {reset && (
              <Tip label="Back to default">
                <Button
                  variant="ghost-muted"
                  size="icon-micro"
                  aria-label={`Reset ${title}`}
                  onClick={reset}
                >
                  <Undo2Icon />
                </Button>
              </Tip>
            )}
          </div>
          {detail && (
            <p className="mt-0.5 text-sm text-pretty text-muted-foreground">
              {detail}
            </p>
          )}
        </div>
        {control}
      </div>
      {children}
    </div>
  );
}

type KeysOf<T> = {
  [K in keyof Settings]: Settings[K] extends T ? K : never;
}[keyof Settings] &
  SettingId;

export function SwitchRow({ id }: { id: KeysOf<boolean> }) {
  const value = useSettings()[id];
  return (
    <Row
      id={id}
      control={
        <Switch
          aria-label={SETTINGS[id].title}
          checked={value}
          onCheckedChange={(checked) => updateSettings({ [id]: checked })}
        />
      }
    />
  );
}

export function SliderControl({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex w-64 items-center gap-3">
      <Slider
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onValueChange={(next) =>
          onChange(typeof next === "number" ? next : (next[0] ?? min))
        }
      />
      <span className="w-12 shrink-0 text-end text-sm text-muted-foreground tabular-nums">
        {value}
        {unit}
      </span>
    </div>
  );
}

export function SliderRow({
  id,
  ...range
}: {
  id: KeysOf<number>;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}) {
  const value = useSettings()[id];
  const change = (next: number) => updateSettings({ [id]: next });
  return (
    <Row
      id={id}
      reset={
        value === DEFAULT_SETTINGS[id]
          ? undefined
          : () => change(DEFAULT_SETTINGS[id])
      }
      control={
        <SliderControl
          label={SETTINGS[id].title}
          value={value}
          onChange={change}
          {...range}
        />
      }
    />
  );
}

export function SelectControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      items={options}
      onValueChange={(next) => next && onChange(next)}
    >
      <SelectTrigger aria-label={label} className="w-52">
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {(Object.keys(options) as T[]).map((option) => (
          <SelectItem key={option} value={option}>
            {options[option]}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function SelectRow<K extends KeysOf<string>>({
  id,
  options,
}: {
  id: K;
  options: Record<Settings[K] & string, string>;
}) {
  const value = useSettings()[id] as Settings[K] & string;
  return (
    <Row
      id={id}
      control={
        <SelectControl
          label={SETTINGS[id].title}
          value={value}
          options={options}
          onChange={(next) => updateSettings({ [id]: next })}
        />
      }
    />
  );
}
