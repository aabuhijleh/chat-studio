import type { RecordedEdit, Take } from "@chat-studio/contracts";
import { DEFAULT_LOOK } from "@chat-studio/contracts";
import type { ReactNode } from "react";

import type { FrameScene } from "./timeline";

/** A tiny made-up app, drawn in place, so settings can show a look without any footage. */
const ROWS = [
  "Plan the launch",
  "Write the notes",
  "Send the invites",
  "Book the room",
];
const rowY = (row: number) => 236 + row * 84;

const click = (id: string, at: number, x: number, y: number, label: string) =>
  ({
    id,
    step: "tasks",
    kind: "click",
    window: "tasks",
    label,
    from: at - 700,
    at,
    to: at + 120,
    point: { x, y },
  }) as const;

export const SAMPLE_TAKE: Take = {
  id: "sample",
  startedAt: 0,
  length: 7000,
  dropped: 0,
  windows: [
    {
      id: "tasks",
      title: "Tasks",
      opener: null,
      width: 1000,
      height: 600,
      openedAt: 0,
      closedAt: null,
    },
  ],
  actions: [
    click("a", 1200, 86, rowY(0), "Tick the first task"),
    click("b", 2900, 86, rowY(2), "Tick the third task"),
    click("c", 5000, 880, 84, "Share"),
  ],
  steps: [
    {
      id: "tasks",
      title: "Tasks",
      caption: "Tick things off as you go",
      narration: "",
      from: 0,
      to: 7000,
    },
  ],
};

export const SAMPLE_EDIT: RecordedEdit = {
  kind: "recorded",
  title: "Sample",
  width: 1280,
  height: 720,
  fps: 60,
  look: DEFAULT_LOOK,
  captions: true,
  voice: null,
  shots: [
    {
      id: "tasks",
      title: "Tasks",
      caption: "Tick things off as you go",
      narration: "",
      take: "sample",
      spans: [{ from: 0, to: 7000, rate: 1 }],
      layout: "auto",
      zooms: [],
      hold: 0,
    },
  ],
};

export function SamplePicture({
  takeTime,
}: Pick<FrameScene, "takeTime">): ReactNode {
  const ticked = (row: number) =>
    (row === 0 && takeTime >= 1200) || (row === 2 && takeTime >= 2900);
  const shared = takeTime >= 5000;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        background: "#fff",
        color: "#0f172a",
        fontSize: 26,
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 60,
          top: 56,
          fontSize: 40,
          fontWeight: 650,
        }}
      >
        This week
      </div>
      <div
        style={{
          position: "absolute",
          left: 800,
          top: 56,
          width: 150,
          height: 56,
          borderRadius: 12,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontWeight: 600,
          color: "#fff",
          background: shared ? "#0f9f6e" : "#2563eb",
        }}
      >
        {shared ? "Shared" : "Share"}
      </div>
      {ROWS.map((title, row) => (
        <div
          key={title}
          style={{
            position: "absolute",
            left: 60,
            right: 60,
            top: rowY(row) - 38,
            height: 76,
            display: "flex",
            alignItems: "center",
            gap: 24,
            borderBottom: "2px solid #e8ecf2",
          }}
        >
          <span
            style={{
              width: 34,
              height: 34,
              marginLeft: 9,
              boxSizing: "border-box",
              borderRadius: 9,
              border: ticked(row) ? "none" : "3px solid #b6c0ce",
              background: ticked(row) ? "#0f9f6e" : "none",
              color: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 24,
              fontWeight: 700,
            }}
          >
            {ticked(row) && "✓"}
          </span>
          <span style={{ color: ticked(row) ? "#64748b" : "inherit" }}>
            {title}
          </span>
        </div>
      ))}
    </div>
  );
}
