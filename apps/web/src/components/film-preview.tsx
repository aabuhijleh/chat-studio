import type { Look } from "@chat-studio/contracts";
import { Timeline } from "@chat-studio/film";
import { FilmFrame } from "@chat-studio/film/frame";
import {
  SAMPLE_EDIT,
  SAMPLE_TAKE,
  SamplePicture,
} from "@chat-studio/film/sample";
import { useEffect, useRef, useState } from "react";

import { useSetting } from "~/settings";

const timeline = new Timeline(
  SAMPLE_EDIT,
  new Map([[SAMPLE_TAKE.id, SAMPLE_TAKE]]),
);
/** The moment that shows best as a still. */
const STILL = 3080;

/** A few seconds of a small sample video, drawn here in the given look by the same code that draws real videos. */
export function FilmPreview({ look }: { look: Look }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [time, setTime] = useState(STILL);
  const reduceMotion = useSetting("reduceMotion");
  useEffect(() => {
    let visible = false;
    let request = 0;
    const still =
      reduceMotion || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const started = performance.now();
    const run = (now: number) => {
      setTime((now - started) % timeline.length);
      request = visible ? requestAnimationFrame(run) : 0;
    };
    const size = new ResizeObserver(([entry]) =>
      setScale(entry!.contentRect.width / SAMPLE_EDIT.width),
    );
    // Off screen it costs nothing.
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry!.isIntersecting && !still;
      if (visible && !request) request = requestAnimationFrame(run);
    });
    size.observe(box.current!);
    seen.observe(box.current!);
    return () => {
      size.disconnect();
      seen.disconnect();
      cancelAnimationFrame(request);
    };
  }, [reduceMotion]);
  return (
    <div
      ref={box}
      aria-hidden="true"
      className="aspect-video w-full overflow-hidden rounded-xl border"
    >
      <div
        className="origin-top-left"
        style={{
          transform: `scale(${scale})`,
          width: SAMPLE_EDIT.width,
          height: SAMPLE_EDIT.height,
        }}
      >
        <FilmFrame
          edit={SAMPLE_EDIT}
          scene={timeline.sceneAt(time)}
          look={look}
          picture={(_, scene) => <SamplePicture takeTime={scene.takeTime} />}
        />
      </div>
    </div>
  );
}
