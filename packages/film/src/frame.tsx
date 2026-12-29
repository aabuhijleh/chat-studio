import {
  BACKDROPS,
  type Look,
  type RecordedEdit,
  type TakeWindow,
} from "@chat-studio/contracts";
import type { ReactNode } from "react";

import { AgentCursor } from "./cursor";
import { BAR, type FrameScene } from "./timeline";

const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';

/** One picture of a recorded video. `picture` draws the inside of a window. */
export function FilmFrame({
  edit,
  scene,
  look = edit.look,
  picture,
}: {
  edit: Pick<RecordedEdit, "width" | "height" | "look">;
  scene: FrameScene;
  look?: Look;
  picture: (window: TakeWindow, scene: FrameScene) => ReactNode;
}) {
  const { width, height } = edit;
  const { camera, caption, cursor } = scene;
  // Sizes are made for a 720 pixel tall picture.
  const unit = Math.min(width, height) / 720;
  const light = BACKDROPS[look.backdrop].text !== "#ffffff";
  const ground = Math.min(1, Math.max(0, (camera.scale - 1) * 5));
  return (
    <div
      style={{
        position: "relative",
        overflow: "hidden",
        width,
        height,
        fontFamily: FONT,
        background: BACKDROPS[look.backdrop].background,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          transformOrigin: "0 0",
          transform: `translate(${width / 2 - camera.x * camera.scale}px, ${height / 2 - camera.y * camera.scale}px) scale(${camera.scale})`,
        }}
      >
        {scene.windows.map(({ window, place }) => (
          <div
            key={window.id}
            data-window={window.id}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: window.width,
              height: window.height + BAR,
              overflow: "hidden",
              borderRadius: 12,
              opacity: place.opacity,
              transformOrigin: "0 0",
              transform: `translate(${place.x}px, ${place.y}px) scale(${place.scale})`,
              boxShadow: "0 34px 90px -22px rgb(0 0 0 / 70%)",
              background: "#1e293b",
            }}
          >
            <div
              style={{
                height: BAR,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                position: "relative",
                color: "#cbd5e1",
                fontSize: 15,
                fontWeight: 500,
              }}
            >
              <span
                style={{
                  position: "absolute",
                  left: 14,
                  display: "flex",
                  gap: 8,
                }}
              >
                {[0, 1, 2].map((dot) => (
                  <span
                    key={dot}
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: 6,
                      background: "#475569",
                    }}
                  />
                ))}
              </span>
              <span
                style={{
                  maxWidth: "70%",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {window.title}
              </span>
            </div>
            <div
              style={{
                position: "relative",
                overflow: "hidden",
                height: window.height,
                background: "#fff",
              }}
            >
              {picture(window, scene)}
            </div>
          </div>
        ))}
      </div>
      {cursor && (
        <div style={{ position: "absolute", left: cursor.x, top: cursor.y }}>
          <AgentCursor
            style={{ ...look.cursor, size: look.cursor.size * 1.25 * unit }}
            press={scene.press}
          />
        </div>
      )}
      {caption && (
        <div
          data-caption
          style={{
            position: "absolute",
            left: "6%",
            right: "6%",
            bottom: 26 * unit,
            textAlign: "center",
            textWrap: "balance",
            fontSize: 29 * unit,
            lineHeight: 1.3,
            fontWeight: 600,
            letterSpacing: "-0.015em",
            opacity: caption.opacity,
            color:
              look.caption === "label" ? "#fff" : BACKDROPS[look.backdrop].text,
          }}
        >
          <span
            style={{
              // Zoomed footage reaches under the words, so they get a ground of their own just then.
              background:
                look.caption === "label"
                  ? "rgb(0 0 0 / 82%)"
                  : `rgb(${light ? "255 255 255" : "8 12 22"} / ${Math.round(ground * 84)}%)`,
              borderRadius: 12 * unit,
              padding: `${6 * unit}px ${18 * unit}px`,
              boxDecorationBreak: "clone",
              WebkitBoxDecorationBreak: "clone",
            }}
          >
            {caption.text}
          </span>
        </div>
      )}
    </div>
  );
}
