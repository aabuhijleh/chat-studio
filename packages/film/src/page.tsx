import type { TakeWindow } from "@chat-studio/contracts";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { FilmFrame } from "./frame";
import type { FilmInput } from "./page-input";
import { Timeline } from "./timeline";

declare global {
  interface Window {
    /** Draws one moment and resolves when it is ready to be photographed. */
    seek?: (seconds: number) => Promise<void>;
  }
}

const input = (await (await fetch("input.json")).json()) as FilmInput;
const timeline = new Timeline(
  input.edit,
  new Map(input.takes.map((take) => [take.id, take])),
);
const root = createRoot(document.getElementById("root")!);

const frameAt = (take: string, window: string, time: number) => {
  const list = input.frames[take]?.[window] ?? [];
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (list[middle]![0] <= time) low = middle;
    else high = middle - 1;
  }
  return list.length > 0 ? { index: low, frame: list[low]! } : null;
};

function Picture({
  take,
  window,
  time,
}: {
  take: string;
  window: TakeWindow;
  time: number;
}) {
  const found = frameAt(take, window.id, time);
  if (!found) return null;
  const [, offset, length, width, height] = found.frame;
  return (
    <img
      src={`frame/${take}/${window.id}/${offset}/${length}`}
      alt=""
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width,
        height,
        maxWidth: "none",
      }}
    />
  );
}

window.seek = async (seconds) => {
  const scene = timeline.sceneAt(seconds * 1000);
  flushSync(() =>
    root.render(
      <FilmFrame
        edit={input.edit}
        scene={scene}
        picture={(window) => (
          <Picture take={scene.take.id} window={window} time={scene.takeTime} />
        )}
      />,
    ),
  );
  await Promise.all([...document.images].map((image) => image.decode()));
};
document.documentElement.dataset.ready = "true";
