import {
  type ChatSummary,
  FromPage,
  type Live,
  type LiveWindow,
  type Pointer,
  type SavedEvent,
  type ToPage,
} from "@chat-studio/contracts";
import type { ServerWebSocket } from "bun";
import { Schema } from "effect";

import type { Chrome, Picture, Window } from "./browser/chrome";
import type { Chats, ChatsOutput } from "./chat/chats";
import type { Log } from "./log";
import { messageOf } from "./refusal";

export interface Session {
  viewer: Viewer | null;
}
export type Socket = ServerWebSocket<Session>;

const readMessage = Schema.decodeUnknownSync(FromPage);

/** One open page: which chat it shows, and the window pictures it gets. */
export class Viewer {
  chat: string | null = null;
  #want: "all" | "active" | "mini" | "none" = "none";
  readonly #streams = new Map<
    string,
    {
      window: Window;
      stop: Promise<() => Promise<void>>;
      waiting: Picture | null;
      busy: boolean;
    }
  >();
  #chrome: Chrome | null = null;
  #width = 0;
  #doing: { text: string; at: number } | null = null;
  #line: Promise<void> = Promise.resolve();
  #waiting = 0;

  constructor(
    readonly socket: Socket,
    readonly chats: Chats,
    readonly log: Log,
  ) {}

  tell(message: ToPage) {
    this.socket.send(JSON.stringify(message));
  }

  hear(raw: string | Buffer) {
    let message: FromPage;
    try {
      message = readMessage(JSON.parse(String(raw)));
    } catch (error) {
      this.log.warn("A page sent something unreadable", {
        error: messageOf(error),
      });
      return;
    }
    if (message.type === "watch") return this.#watch(message);
    if (message.type === "drawn") {
      const stream = this.#streams.get(message.window);
      if (!stream) return;
      stream.busy = false;
      if (stream.waiting) this.#send(message.window, stream.waiting);
      return;
    }
    // One after the other: a key must never overtake the click that chose its field.
    // Pointer moves are many, and only the newest matters, so a busy line skips them.
    if (
      message.type === "pointer" &&
      message.kind === "move" &&
      this.#waiting > 3
    )
      return;
    this.#waiting++;
    this.#line = this.#line
      .then(() => this.#input(message))
      .finally(() => {
        this.#waiting--;
      });
  }

  #watch({ chat, after, windows }: Extract<FromPage, { type: "watch" }>) {
    if (chat !== this.chat) {
      this.chat = chat;
      if (chat) {
        try {
          const events = this.chats.options.store.events(chat, after);
          this.tell({ type: "events", chat, from: after, events });
          const space = this.chats.peek(chat);
          if (space) this.tell({ type: "live", chat, live: space.live });
          this.tell({
            type: "windows",
            chat,
            windows: space?.chrome?.list() ?? [],
          });
        } catch (error) {
          this.log.warn("A chat could not be opened", {
            chat,
            error: messageOf(error),
          });
        }
      }
    }
    this.#want = windows;
    this.sync();
  }

  /** Streams exactly the windows this page shows, and nothing else. */
  sync() {
    const chrome = (this.chat && this.chats.peek(this.chat)?.chrome) || null;
    const width = this.#want === "mini" ? 640 : 1280;
    const wanted =
      !chrome || this.#want === "none"
        ? []
        : this.#want === "all"
          ? [...chrome.windows.values()]
          : chrome.active
            ? [chrome.active]
            : [];
    const changed = chrome !== this.#chrome || width !== this.#width;
    for (const [id, stream] of this.#streams)
      if (changed || !wanted.includes(stream.window)) {
        this.#streams.delete(id);
        void stream.stop.then((stop) => stop()).catch(() => {});
      }
    this.#chrome = chrome;
    this.#width = width;
    for (const window of wanted) {
      if (this.#streams.has(window.id)) continue;
      const stop = window.watch(
        { quality: 62, width, everyFrame: 1 },
        (picture) => {
          const stream = this.#streams.get(window.id);
          if (stream?.window !== window) return;
          // A page that is still drawing gets only the newest picture when it is ready.
          if (stream.busy) stream.waiting = picture;
          else this.#send(window.id, picture);
        },
      );
      stop.catch(() => {});
      this.#streams.set(window.id, {
        window,
        stop,
        waiting: null,
        busy: false,
      });
    }
  }

  #send(id: string, picture: Picture) {
    const stream = this.#streams.get(id);
    if (!stream) return;
    stream.busy = true;
    stream.waiting = null;
    const name = new TextEncoder().encode(id);
    const message = new Uint8Array(5 + name.length + picture.data.length);
    const view = new DataView(message.buffer);
    view.setUint8(0, name.length);
    view.setUint16(1, picture.width);
    view.setUint16(3, picture.height);
    message.set(name, 5);
    message.set(picture.data, 5 + name.length);
    this.socket.send(message);
  }

  async #input(
    message: Exclude<FromPage, { type: "watch" } | { type: "drawn" }>,
  ) {
    if (!this.chat) return;
    const space = this.chats.peek(this.chat);
    // Clicks count only while you have control, whatever an old page still sends.
    if (!space?.chrome || space.chat().hold !== "driving") return;
    const window = space.chrome.windows.get(message.window);
    if (!window) return;
    if (message.type !== "pointer" || message.kind !== "move")
      space.chrome.focus(window);
    space.lastUsed = Date.now();
    try {
      const did = await window.input(message);
      if (
        !did ||
        (this.#doing?.text === did && Date.now() - this.#doing.at < 4000)
      )
        return;
      this.#doing = { text: did, at: Date.now() };
      if (space.doings.length < 60)
        space.doings.push(`${did} in “${window.title}”`);
    } catch (error) {
      this.log.debug("Input did not arrive", { error: messageOf(error) });
    }
  }

  close() {
    this.#want = "none";
    this.chat = null;
    this.sync();
  }
}

/** Passes news to every open page. A page gets the details of its open chat, and only the summary of the others. */
export class Hub implements ChatsOutput {
  readonly viewers = new Set<Viewer>();

  all(message: ToPage) {
    const text = JSON.stringify(message);
    for (const { socket } of this.viewers) socket.send(text);
  }
  #open(chat: string, message: ToPage) {
    for (const viewer of this.viewers)
      if (viewer.chat === chat) viewer.tell(message);
  }

  events(chat: string, saved: readonly SavedEvent[]) {
    this.#open(chat, {
      type: "events",
      chat,
      from: (saved[0]?.seq ?? 1) - 1,
      events: saved,
    });
  }
  summary(summary: ChatSummary) {
    this.all({ type: "chat", summary });
  }
  gone(chat: string) {
    this.all({ type: "gone", chat });
  }
  live(chat: string, live: Live) {
    this.#open(chat, { type: "live", chat, live });
  }
  windows(chat: string, windows: LiveWindow[]) {
    this.#open(chat, { type: "windows", chat, windows });
    for (const viewer of this.viewers) if (viewer.chat === chat) viewer.sync();
  }
  pointer(chat: string, pointer: Pointer) {
    this.#open(chat, { type: "pointer", chat, pointer });
  }
}
