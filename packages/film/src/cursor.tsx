import type { CursorStyle } from "@chat-studio/contracts";

import { mix } from "./motion";

const PATHS = {
  kite: "M4.2 3.4 26 11.2c1.3.5 1.3 2.3 0 2.8l-8.2 3-3 8.2c-.5 1.3-2.3 1.3-2.8 0L3 5c-.4-1 .3-2 1.2-1.6Z",
  arrow: "M4 3v20.5l5.6-5 3.8 8.2 4.4-2-3.7-8H22Z",
  star: "m4 3 8.4 3.6L20 2.8l-.8 8.6 6.6 5.8-8.4 2-3.6 7.6-4.4-7.4-8-1 5.4-6.6Z",
  bolt: "M4 3h13l-4.4 8.2H22L8.2 27l3.4-11H4.6Z",
  heart:
    "M4 3c4.6-1.2 7.4.6 9 3.8 3.2-2.4 8-2.2 10.4 1.2 2.6 3.8.4 8.6-3.2 11.4L10 25.6 4.4 14.4C2.6 10.600 2.4 6 4 3Z",
  drop: "M4 3c8.400.8 15.400 3.600 18.800 9.200 3.200 5.400.2 12.200-6.400 13.200-7 .8-11.600-4.400-11.900-11.200Z",
};

/**
 * The agent's pointer, with its tip at the parent's origin.
 * `press` runs from 0 (the click lands) to 1 (the effect is over).
 */
export function AgentCursor({
  style,
  press = 1,
}: {
  style: CursorStyle;
  press?: number;
}) {
  const { shape, color, size, effect, image, path } = style;
  const squash = press < 1 ? mix(0.78, 1, Math.min(1, press * 2)) : 1;
  const spread = size * 1.9;
  return (
    <div
      style={{
        position: "relative",
        width: 0,
        height: 0,
        pointerEvents: "none",
      }}
      data-agent-cursor
    >
      {press < 1 && effect !== "press" && (
        <svg
          style={{
            position: "absolute",
            overflow: "visible",
            left: -spread,
            top: -spread,
            opacity: 1 - press,
          }}
          width={spread * 2}
          height={spread * 2}
          viewBox="-50 -50 100 100"
          aria-hidden="true"
        >
          {effect === "ripple" ? (
            <>
              <circle r={mix(8, 46, press)} fill={color} opacity={0.22} />
              <circle
                r={mix(8, 46, press)}
                fill="none"
                stroke={color}
                strokeWidth={mix(7, 1.5, press)}
              />
            </>
          ) : effect === "confetti" ? (
            Array.from({ length: 14 }, (_, piece) => {
              const angle = piece * 2.4;
              const far = mix(8, 26 + (piece % 4) * 7, press);
              return (
                <rect
                  key={piece}
                  x={-3.5}
                  y={-2}
                  width={7}
                  height={4}
                  rx={1}
                  fill={["#ffd977", "#5b8cff", "#4ade80", color][piece % 4]}
                  transform={`translate(${Math.cos(angle) * far} ${Math.sin(angle) * far + press * press * 14}) rotate(${piece * 40 + press * 200})`}
                />
              );
            })
          ) : (
            Array.from({ length: 8 }, (_, ray) => (
              <line
                key={ray}
                x1={0}
                x2={0}
                y1={-mix(14, 34, press)}
                y2={-mix(22, 46, press)}
                stroke={color}
                strokeWidth={5}
                strokeLinecap="round"
                transform={`rotate(${ray * 45})`}
              />
            ))
          )}
        </svg>
      )}
      <svg
        style={{
          position: "absolute",
          overflow: "visible",
          filter: "drop-shadow(0 2px 4px rgb(0 0 0 / 45%))",
          left: shape === "spot" ? -size / 2 : (-3.6 / 30) * size,
          top: shape === "spot" ? -size / 2 : (-3 / 30) * size,
          transform: `scale(${squash})`,
          transformOrigin: shape === "spot" ? "center" : "12% 10%",
        }}
        width={size}
        height={size}
        viewBox="0 0 30 30"
        aria-hidden="true"
      >
        {shape === "image" ? (
          <image
            href={image}
            width={30}
            height={30}
            preserveAspectRatio="xMinYMin meet"
          />
        ) : shape === "spot" ? (
          <>
            <circle cx={15} cy={15} r={13} fill={color} opacity={0.35} />
            <circle
              cx={15}
              cy={15}
              r={6}
              fill={color}
              stroke="#fff"
              strokeWidth={2}
            />
          </>
        ) : (
          <>
            <path
              d={shape === "path" ? (path ?? PATHS.kite) : PATHS[shape]}
              fill={color}
              stroke="#fff"
              strokeWidth={2.4}
              strokeLinejoin="round"
            />
            {shape === "kite" && (
              <path
                d="m9.5 8.6 8 2.9-4.6 1.5-1.5 4.4Z"
                fill="#fff"
                opacity={0.92}
              />
            )}
          </>
        )}
      </svg>
    </div>
  );
}
