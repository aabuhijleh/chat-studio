import type { FromPage, ToPage } from "@chat-studio/contracts";

import { createStore, useStore } from "~/lib/store";

import { SERVER } from "./api";
import { receiveFrame } from "./frames";

/**
 * The page's line to the server.
 *
 *   connecting ──open──▶ open ──closed──▶ waiting ──timer, or the page is seen again──▶ connecting
 *        └──────────────closed─────────────▲
 *
 * One function owns the state, so there is never a second socket and never a second timer.
 */
export type ConnectionState = "connecting" | "open" | "waiting";

const state = createStore<ConnectionState>("connecting");
export const useConnection = () => useStore(state);

let socket: WebSocket | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let tries = 0;
let hear: (message: ToPage) => void = () => {};
let opened: () => void = () => {};

function connect() {
  if (timer) clearTimeout(timer);
  timer = null;
  state.set("connecting");
  const mine = new WebSocket(`${SERVER.replace(/^http/, "ws")}/api/live`);
  mine.binaryType = "arraybuffer";
  socket = mine;
  mine.onopen = () => {
    if (socket !== mine) return mine.close();
    tries = 0;
    state.set("open");
    opened();
  };
  mine.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
    if (socket !== mine) return;
    if (typeof data === "string") hear(JSON.parse(data) as ToPage);
    else receiveFrame(data);
  };
  mine.onclose = () => {
    if (socket !== mine) return;
    socket = null;
    state.set("waiting");
    // Soon at first, because a restart takes a second. Later less often.
    timer = setTimeout(connect, Math.min(5000, 250 * 1.6 ** tries++));
  };
}

export function startConnection(handlers: {
  hear: (message: ToPage) => void;
  opened: () => void;
}) {
  ({ hear, opened } = handlers);
  connect();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.get() === "waiting") connect();
  });
}

/** Sends if the line is open. What the page watches is sent again after a reconnect. */
export function tell(message: FromPage) {
  if (socket?.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify(message));
}
