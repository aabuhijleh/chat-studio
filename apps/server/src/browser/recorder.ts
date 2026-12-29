import { rm } from "node:fs/promises";

import type {
  Action,
  Take,
  TakeStep,
  TakeWindow,
} from "@chat-studio/contracts";

import { messageOf, Refusal } from "../refusal";
import type { Chrome, Window } from "./chrome";
import { countDropped, FootageWriter, newFolder, saveTake } from "./footage";
import type { Act, Done, Hand } from "./hand";
import { PERFORM } from "./hand";

export interface ScriptStep {
  id: string;
  title: string;
  caption: string;
  narration: string;
  actions: readonly Act[];
}

export interface RecordOptions {
  id: string;
  folder: string;
  steps: readonly ScriptStep[];
  fps: number;
  quality?: number;
  progress(label: string, share: number): void;
}

/** Tells where a recording went wrong, so the agent can fix that action and nothing else. */
export class TakeFailed extends Refusal {
  constructor(step: ScriptStep, index: number, error: unknown) {
    super(
      `The recording stopped at step “${step.id}”, action ${index + 1} (${step.actions[index]?.do}). ${messageOf(error)}`,
      "failed",
    );
  }
}

/** Runs a script once with the camera on. Keeps the pictures of every window and the time of every action. */
export async function record(
  chrome: Chrome,
  hand: Hand,
  options: RecordOptions,
): Promise<Take> {
  await newFolder(options.folder);
  const startedAt = Date.now();
  const cameras = new Map<
    string,
    {
      window: Window;
      writer: FootageWriter;
      info: TakeWindow;
      stop: Promise<() => Promise<void>>;
      first: Promise<void>;
    }
  >();
  const film = (window: Window) => {
    if (cameras.has(window.id)) return;
    const writer = new FootageWriter(options.folder, window.id);
    let seen = () => {};
    const first = new Promise<void>((resolve) => {
      seen = resolve;
    });
    const stop = window.watch(
      {
        quality: options.quality ?? 88,
        width: window.size.width * 2,
        everyFrame: options.fps >= 60 ? 1 : 2,
      },
      ({ data, at, width, height }) => {
        writer.add(at - startedAt, data, width, height);
        seen();
      },
    );
    // A window can close before its camera runs. Whether that matters is decided at the end.
    stop.catch(() => {});
    cameras.set(window.id, {
      window,
      writer,
      stop,
      first,
      info: {
        id: window.id,
        title: window.title,
        opener: window.opener?.id ?? null,
        ...window.size,
        openedAt: Math.max(0, window.openedAt - startedAt),
        closedAt: null,
      },
    });
  };
  const look = () => {
    for (const window of chrome.windows.values()) film(window);
    for (const camera of cameras.values()) {
      if (camera.window.closed)
        camera.info = {
          ...camera.info,
          closedAt: camera.info.closedAt ?? Date.now() - startedAt,
        };
      else
        camera.info = {
          ...camera.info,
          title: camera.window.title,
          ...camera.window.size,
        };
    }
  };
  const actions: Action[] = [];
  const steps: TakeStep[] = [];
  const total = options.steps.reduce(
    (sum, step) => sum + step.actions.length,
    0,
  );
  let made = 0;
  const watcher = setInterval(look, 15);
  try {
    look();
    // The first picture must be there before anything moves.
    await Promise.race([
      Promise.all([...cameras.values()].map(({ first }) => first)),
      Bun.sleep(2000),
    ]);
    for (const step of options.steps) {
      const from = Date.now() - startedAt;
      await Bun.sleep(260);
      for (const [index, act] of step.actions.entries()) {
        options.progress(`Recording: ${step.title}`, made / total);
        let done: Done | null;
        try {
          done = await hand.perform(act, PERFORM);
        } catch (error) {
          throw error instanceof Refusal
            ? new TakeFailed(step, index, error)
            : error;
        }
        look();
        made++;
        if (done)
          actions.push(toAction(done, step.id, startedAt, actions.length));
      }
      // Time to see what the step did.
      await Bun.sleep(1000);
      steps.push({
        id: step.id,
        title: step.title,
        caption: step.caption,
        narration: step.narration,
        from,
        to: Date.now() - startedAt,
      });
    }
    clearInterval(watcher);
    look();
    for (const [id, { stop, window, writer }] of cameras) {
      try {
        await (
          await stop
        )();
      } catch (error) {
        if (!window.closed) throw error;
      }
      if (window.closed && writer.frames.length === 0) {
        // Too short to be seen.
        await writer.close();
        cameras.delete(id);
      }
    }
    const step = options.fps >= 60 ? 1000 / 60 : 1000 / 30;
    let dropped = 0;
    for (const { writer } of cameras.values()) {
      dropped += countDropped(writer.frames, step);
      await writer.close();
    }
    const take: Take = {
      id: options.id,
      startedAt,
      length: Date.now() - startedAt,
      windows: [...cameras.values()].map(({ info }) => info),
      actions,
      steps,
      dropped,
    };
    await saveTake(options.folder, take);
    return take;
  } catch (error) {
    clearInterval(watcher);
    for (const { stop, writer } of cameras.values()) {
      await stop.then((end) => end()).catch(() => {});
      await writer.close().catch(() => {});
    }
    await rm(options.folder, { recursive: true, force: true });
    throw error;
  }
}

const toAction = (
  done: Done,
  step: string,
  startedAt: number,
  index: number,
): Action => ({
  id: `${step}-${index + 1}`,
  step,
  kind: done.kind,
  window: done.window,
  label: done.label,
  from: done.from - startedAt,
  at: done.at - startedAt,
  to: done.to - startedAt,
  ...(done.point && { point: done.point }),
  ...(done.end && { end: done.end }),
  ...(done.box && { box: done.box }),
  ...(done.keys && { keys: done.keys.map((at) => at - startedAt) }),
});
