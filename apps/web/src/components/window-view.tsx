import type { LiveWindow } from "@chat-studio/contracts";
import { AgentCursor } from "@chat-studio/film/cursor";
import { detectPlatform } from "@tanstack/react-hotkeys";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { playClick } from "~/lib/click";
import { cn } from "~/lib/utils";
import { tell } from "~/session/connection";
import { showWindow } from "~/session/frames";
import { useOpen } from "~/session/studio";
import { settings, useSetting } from "~/settings";

const EFFECT = 480;
const BUTTONS = ["left", "middle", "right"] as const;
const MAC = detectPlatform() === "mac";

/** Where the agent's pointer is in this window, moving as it moves, with its click effect and sound. */
function LivePointer({ window, scale }: { window: LiveWindow; scale: number }) {
  const pointer = useOpen((value) =>
    value.pointer?.window === window.id ? value.pointer : null,
  );
  const cursor = useSetting("look").cursor;
  const [press, setPress] = useState(1);
  const clicked = pointer?.click ? pointer.id : null;
  useEffect(() => {
    if (clicked === null) return;
    const { sound, soundOn, volume } = settings.get().look;
    if (soundOn) playClick(sound, volume);
    const started = performance.now();
    let request = requestAnimationFrame(function run(now) {
      const progress = Math.min(1, Math.max(0, now - started) / EFFECT);
      setPress(progress);
      if (progress < 1) request = requestAnimationFrame(run);
    });
    return () => {
      cancelAnimationFrame(request);
      setPress(1);
    };
  }, [clicked]);
  if (!pointer) return null;
  return (
    <div
      className="pointer-events-none absolute top-0 left-0 ease-in-out will-change-transform"
      style={{
        transform: `translate(${pointer.x * scale}px, ${pointer.y * scale}px)`,
        transition: `transform ${pointer.travel}ms`,
      }}
    >
      <AgentCursor
        style={{ ...cursor, size: Math.max(14, cursor.size * 0.8) }}
        press={press}
      />
    </div>
  );
}

/** The live picture of one window. While you drive, your pointer and keys go to it. */
export function WindowView({
  window,
  driving = false,
  pointer = true,
}: {
  window: LiveWindow;
  driving?: boolean;
  pointer?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(0);
  const [seen, setSeen] = useState(false);
  const { id, width, height } = window;

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry!.contentRect;
      setScale(Math.min(w / width, h / height));
    });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [width, height]);

  useEffect(
    () =>
      showWindow(id, (picture, pageWidth, pageHeight) => {
        const target = canvas.current;
        if (!target) return;
        const k = picture.width / pageWidth;
        // A popup's picture can be taller than its page. Only the page is shown.
        const [w, h] = [
          Math.min(picture.width, Math.round(width * k)),
          Math.min(picture.height, Math.round(height * k)),
        ];
        if (target.width !== w || target.height !== h) {
          target.width = w;
          target.height = h;
        }
        target.getContext("2d", { alpha: false })!.drawImage(picture, 0, 0);
        void pageHeight;
        setSeen(true);
      }),
    [id, width, height],
  );

  const at = (event: { clientX: number; clientY: number }) => {
    const frame = canvas.current!.getBoundingClientRect();
    return {
      x: Math.round((event.clientX - frame.left) / scale),
      y: Math.round((event.clientY - frame.top) / scale),
    };
  };
  const point =
    (kind: "move" | "down" | "up") => (event: PointerEvent<HTMLElement>) => {
      if (kind === "down") {
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      tell({
        type: "pointer",
        window: id,
        kind,
        ...at(event),
        button: BUTTONS[event.button] ?? "left",
        clicks: Math.max(1, event.detail),
      });
    };
  const press = (kind: "down" | "up") => (event: KeyboardEvent) => {
    // The key is for the app in the window, not for Chat Studio's own shortcuts.
    event.stopPropagation();
    // The browser turns this one into a paste, which brings the text along.
    if (
      (MAC ? event.metaKey : event.ctrlKey) &&
      event.key.toLowerCase() === "v"
    )
      return;
    if (event.key === "Tab" || event.key.length > 1 || !event.metaKey)
      event.preventDefault();
    tell({
      type: "key",
      window: id,
      kind,
      key: event.key,
      code: event.code,
      modifiers:
        Number(event.altKey) +
        Number(event.ctrlKey) * 2 +
        Number(event.metaKey) * 4 +
        Number(event.shiftKey) * 8,
    });
  };

  return (
    <div
      ref={box}
      className="relative flex size-full min-h-0 items-center justify-center overflow-hidden"
    >
      <div
        className={cn(
          "relative outline-none",
          driving && "cursor-crosshair touch-none",
        )}
        style={{ width: width * scale, height: height * scale }}
        {...(driving && {
          role: "application",
          "aria-label": `${window.title}. Your clicks and keys go to this window.`,
          tabIndex: 0,
          onPointerMove: point("move"),
          onPointerDown: point("down"),
          onPointerUp: point("up"),
          onContextMenu: (event) => event.preventDefault(),
          onWheel: (event) =>
            tell({
              type: "wheel",
              window: id,
              ...at(event),
              dx: event.deltaX,
              dy: event.deltaY,
            }),
          onKeyDown: press("down"),
          onKeyUp: press("up"),
          onPaste: (event) => {
            event.preventDefault();
            event.stopPropagation();
            const text = event.clipboardData.getData("text/plain");
            if (text) tell({ type: "text", window: id, text });
          },
        })}
      >
        <canvas
          ref={canvas}
          className={cn(
            "block size-full bg-white transition-opacity",
            !seen && "opacity-0",
          )}
        />
        {pointer && !driving && scale > 0 && (
          <LivePointer window={window} scale={scale} />
        )}
      </div>
    </div>
  );
}
