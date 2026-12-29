import {
  type Backdrop,
  BACKDROPS,
  CLICK_EFFECTS,
  CLICK_SOUNDS,
  type ClickEffect,
  type ClickSound,
  CURSOR_SHAPES,
  type CursorStyle,
  DEFAULT_CURSOR,
  DEFAULT_LOOK,
  presetOf,
  type PresetId,
  PRESETS,
  withPreset,
} from "@chat-studio/contracts";
import { AgentCursor } from "@chat-studio/film/cursor";
import { CheckIcon, UploadIcon } from "lucide-react";
import { type PointerEvent, useRef, useState } from "react";

import { playClick } from "~/lib/click";
import { cn } from "~/lib/utils";
import { settings, updateLook, useSettings } from "~/settings";
import { notify } from "~/ui";

import { FilmPreview } from "../film-preview";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Row, Section, SelectControl, SliderControl } from "./parts";

export const COLORS = {
  orange: "#ff5c38",
  blue: "#346bf1",
  purple: "#8b5cf6",
  green: "#0fa47a",
  yellow: "#f5b301",
  black: "#111827",
  red: "#e5484d",
  pink: "#ec4899",
};

const EFFECT_NAMES: Record<ClickEffect, string> = {
  ripple: "Ripple",
  burst: "Burst",
  confetti: "Confetti",
  press: "Press only",
};
const SOUND_NAMES: Record<ClickSound, string> = {
  soft: "Soft tap",
  mouse: "Mouse",
  pop: "Pop",
};
const named = <T extends string>(ids: readonly T[], names: Record<T, string>) =>
  Object.fromEntries(ids.map((id) => [id, names[id]])) as Record<T, string>;

const PICTURE_BYTES = 200_000;

export function LookSettings() {
  const { look, addedCursors } = useSettings();
  const { cursor } = look;
  const [press, setPress] = useState(1);
  const [at, setAt] = useState({ x: 50, y: 42 });
  const picture = useRef<HTMLInputElement>(null);
  const change = (next: Partial<CursorStyle>) =>
    updateLook({ cursor: { ...settings.get().look.cursor, ...next } });
  const click = () => {
    const now = settings.get().look;
    if (now.soundOn) playClick(now.sound, now.volume);
    const started = performance.now();
    const run = (time: number) => {
      const progress = Math.min(1, Math.max(0, (time - started) / 480));
      setPress(progress);
      if (progress < 1) requestAnimationFrame(run);
    };
    requestAnimationFrame(run);
  };
  const follow = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setAt({
      x: ((event.clientX - box.left) / box.width) * 100,
      y: ((event.clientY - box.top) / box.height) * 100,
    });
  };
  const addPicture = (file: File | undefined) => {
    if (!file) return;
    if (file.size > PICTURE_BYTES) return notify("Use a picture under 200 KB.");
    const reader = new FileReader();
    reader.onload = () =>
      change({ shape: "image", image: reader.result as string });
    reader.readAsDataURL(file);
  };
  const active = presetOf(look);
  return (
    <>
      <FilmPreview look={look} />

      <section aria-label="Start from a look">
        <h2 className="mb-2.5 px-1 text-base font-semibold">
          Start from a look
        </h2>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {(Object.keys(PRESETS) as PresetId[]).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === active}
              onClick={() => {
                updateLook(withPreset(settings.get().look, id));
                click();
              }}
              className={cn(
                "cursor-pointer rounded-xl border p-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                id === active && "border-primary bg-accent",
              )}
            >
              <span
                className="flex h-20 items-center justify-center rounded-lg"
                style={{
                  background: BACKDROPS[PRESETS[id].backdrop].background,
                }}
              >
                <AgentCursor
                  style={{ ...cursor, ...PRESETS[id].cursor, size: 30 }}
                  press={0.45}
                />
              </span>
              <span className="flex h-7 items-center justify-between px-1 pt-1 text-sm font-medium">
                {PRESETS[id].label}
                {id === active && <CheckIcon className="size-4" />}
              </span>
            </button>
          ))}
        </div>
      </section>

      <Section title="Cursor">
        <button
          type="button"
          onPointerMove={follow}
          onClick={click}
          className="relative block h-36 w-full cursor-none overflow-hidden rounded-t-xl bg-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className="absolute inset-x-0 bottom-3 text-center text-sm text-slate-600">
            Move and click here to try it
          </span>
          <span
            className="absolute"
            style={{ left: `${at.x}%`, top: `${at.y}%` }}
          >
            <AgentCursor style={cursor} press={press} />
          </span>
        </button>
        <Row
          id="shape"
          control={
            <div className="flex flex-wrap items-center gap-1">
              {[
                ...CURSOR_SHAPES.map((shape) => ({ shape })),
                ...addedCursors.map(({ shape, image, path }) => ({
                  shape,
                  ...(image && { image }),
                  ...(path && { path }),
                })),
              ].map((own, index) => {
                const chosen =
                  cursor.shape === own.shape &&
                  (!("image" in own) || cursor.image === own.image) &&
                  (!("path" in own) || cursor.path === own.path);
                return (
                  <Button
                    key={index}
                    variant={chosen ? "outline" : "ghost"}
                    size="icon-xl"
                    aria-label={
                      own.shape === "image"
                        ? "Your picture"
                        : own.shape === "path"
                          ? "A cursor the agent drew"
                          : `${own.shape} cursor`
                    }
                    aria-pressed={chosen}
                    onClick={() => change(own)}
                  >
                    <span
                      className={
                        own.shape === "spot"
                          ? ""
                          : "-translate-x-2.5 -translate-y-2.5"
                      }
                    >
                      <AgentCursor style={{ ...cursor, ...own, size: 24 }} />
                    </span>
                  </Button>
                );
              })}
              <Button
                variant="outline"
                size="sm"
                className="ms-1.5"
                onClick={() => picture.current?.click()}
              >
                <UploadIcon />
                Add yours
              </Button>
              <input
                ref={picture}
                type="file"
                accept="image/png,image/svg+xml,image/webp"
                hidden
                onChange={(event) => {
                  addPicture(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </div>
          }
        />
        <Row
          id="color"
          control={
            <div className="flex flex-wrap items-center gap-2">
              {Object.entries(COLORS).map(([name, color]) => (
                <button
                  key={color}
                  type="button"
                  aria-label={name}
                  aria-pressed={cursor.color === color}
                  onClick={() => change({ color })}
                  className={cn(
                    "size-6 cursor-pointer rounded-full border border-white/25 outline-offset-2 outline-foreground focus-visible:outline-2",
                    cursor.color === color && "outline-2",
                  )}
                  style={{ background: color }}
                />
              ))}
              <input
                type="color"
                aria-label="Another color"
                value={cursor.color}
                onChange={(event) => change({ color: event.target.value })}
                className="h-7 w-9 cursor-pointer rounded-md border bg-transparent p-0.5"
              />
            </div>
          }
        />
        <Row
          id="size"
          reset={
            cursor.size === DEFAULT_CURSOR.size
              ? undefined
              : () => change({ size: DEFAULT_CURSOR.size })
          }
          control={
            <SliderControl
              label="Size"
              value={cursor.size}
              min={18}
              max={56}
              unit="px"
              onChange={(size) => change({ size })}
            />
          }
        />
        <Row
          id="effect"
          control={
            <SelectControl
              label="Click effect"
              value={cursor.effect}
              options={named(CLICK_EFFECTS, EFFECT_NAMES)}
              onChange={(effect) => {
                change({ effect });
                click();
              }}
            />
          }
        />
      </Section>

      <Section title="Sound">
        <Row
          id="soundOn"
          control={
            <Switch
              aria-label="Click sounds"
              checked={look.soundOn}
              onCheckedChange={(soundOn) => updateLook({ soundOn })}
            />
          }
        />
        {look.soundOn && (
          <Row
            id="sound"
            control={
              <SelectControl
                label="Sound"
                value={look.sound}
                options={named(CLICK_SOUNDS, SOUND_NAMES)}
                onChange={(sound) => {
                  updateLook({ sound });
                  click();
                }}
              />
            }
          />
        )}
        {look.soundOn && (
          <Row
            id="volume"
            reset={
              look.volume === DEFAULT_LOOK.volume
                ? undefined
                : () => updateLook({ volume: DEFAULT_LOOK.volume })
            }
            control={
              <SliderControl
                label="Volume"
                value={look.volume}
                min={5}
                max={100}
                step={5}
                unit="%"
                onChange={(volume) => updateLook({ volume })}
              />
            }
          />
        )}
      </Section>

      <Section title="Frame">
        <Row
          id="backdrop"
          control={
            <div className="flex gap-2">
              {(Object.keys(BACKDROPS) as Backdrop[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-label={BACKDROPS[id].label}
                  aria-pressed={look.backdrop === id}
                  onClick={() => updateLook({ backdrop: id })}
                  className={cn(
                    "h-8 w-12 cursor-pointer rounded-md border border-white/20 outline-offset-2 outline-foreground focus-visible:outline-2",
                    look.backdrop === id && "outline-2",
                  )}
                  style={{ background: BACKDROPS[id].background }}
                />
              ))}
            </div>
          }
        />
        <Row
          id="caption"
          control={
            <ToggleGroup
              aria-label="Caption style"
              value={[look.caption]}
              onValueChange={([value]) =>
                value && updateLook({ caption: value as "plain" | "label" })
              }
            >
              <ToggleGroupItem value="plain">Plain</ToggleGroupItem>
              <ToggleGroupItem value="label">On a label</ToggleGroupItem>
            </ToggleGroup>
          }
        />
      </Section>
    </>
  );
}
