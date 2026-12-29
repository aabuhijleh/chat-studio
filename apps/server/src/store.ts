import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  blankChat,
  type ChatEvent,
  type ChatState,
  ChatSummary,
  evolve,
  readSettings,
  SavedEvent,
  type Settings,
  summarize,
} from "@chat-studio/contracts";
import { Schema } from "effect";

const readEvent = Schema.decodeUnknownSync(SavedEvent.fields.event);
const readSummary = Schema.decodeUnknownSync(ChatSummary);

/** Goes up when `summarize` counts something in a new way, so saved summaries are made again. */
const SUMMARIES = 2;
const TABLES = [
  `create table events (chat text not null, seq integer not null, at integer not null, body text not null, primary key (chat, seq)) without rowid;
   create table chats (id text primary key, updated integer not null, summary text not null, words text not null, deleting integer not null default 0);
   create index chats_by_time on chats (updated desc);
   create table settings (key text primary key, value text not null);
   create table notes (id text primary key, project text not null, name text not null, body text not null, at integer not null);`,
  `create table made (what text primary key, version integer not null)`,
];

export interface Note {
  id: string;
  project: string;
  name: string;
  text: string;
  at: number;
}

/** Where chats, settings and notes are kept. The list of events is the truth; the rest can be made again from it. */
export class Store {
  readonly #db: Database;

  private constructor(db: Database) {
    this.#db = db;
  }

  static open(data: string): Store {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    const db = new Database(join(data, "studio.sqlite"), {
      create: true,
      strict: true,
    });
    db.run("pragma journal_mode = wal");
    // A crash of the app loses nothing. Only a power cut could undo the last moments.
    db.run("pragma synchronous = normal");
    db.run("pragma busy_timeout = 3000");
    const { user_version: version } = db.query("pragma user_version").get() as {
      user_version: number;
    };
    for (let next = version; next < TABLES.length; next++)
      db.transaction(() => {
        db.run(TABLES[next]!);
        db.run(`pragma user_version = ${next + 1}`);
      })();
    const store = new Store(db);
    store.#refresh();
    return store;
  }

  /** Makes the summaries again from the events, once after each change to what they say. */
  #refresh() {
    const made = this.#db
      .query("select version from made where what = 'summaries'")
      .get() as { version: number } | null;
    if (made?.version === SUMMARIES) return;
    this.#db.transaction(() => {
      const ids = this.#db.query("select id from chats").all() as {
        id: string;
      }[];
      const save = this.#db.query(
        "update chats set summary = $summary where id = $id",
      );
      for (const { id } of ids) {
        const chat = this.chat(id);
        if (chat) save.run({ id, summary: JSON.stringify(summarize(chat)) });
      }
      this.#db
        .query(
          "insert or replace into made (what, version) values ('summaries', ?)",
        )
        .run(SUMMARIES);
    })();
  }

  /** For looking at the data while no server runs. Null when there is none yet. */
  static read(data: string): Store | null {
    const file = join(data, "studio.sqlite");
    if (!existsSync(file)) return null;
    try {
      // SQLite must open its side files to see what a crashed server wrote last, so read-only is asked of it afterwards.
      const db = new Database(file, {
        create: false,
        readwrite: true,
        strict: true,
      });
      db.run("pragma query_only = 1");
      db.run("pragma busy_timeout = 3000");
      db.query("select 1 from chats limit 1").get();
      return new Store(db);
    } catch {
      return null;
    }
  }

  close() {
    this.#db.close();
  }

  /** Saves events and the chat's summary together, and returns the chat after them. */
  append(
    chat: ChatState,
    events: readonly ChatEvent[],
    now = Date.now(),
  ): { chat: ChatState; saved: SavedEvent[] } {
    const saved: SavedEvent[] = [];
    let next = chat;
    for (const event of events) {
      const entry = { seq: next.seq + 1, at: now, event };
      saved.push(entry);
      next = evolve(next, entry);
    }
    const words = saved.flatMap(({ event }) =>
      event.type === "message.sent"
        ? [event.message.text]
        : event.type === "chat.created" || event.type === "chat.renamed"
          ? [event.title]
          : [],
    );
    this.#db.transaction(() => {
      const add = this.#db.query(
        "insert into events (chat, seq, at, body) values (?, ?, ?, ?)",
      );
      for (const { seq, at, event } of saved)
        add.run(chat.id, seq, at, JSON.stringify(event));
      this.#db
        .query(
          `insert into chats (id, updated, summary, words) values ($id, $updated, $summary, $words)
           on conflict (id) do update set updated = $updated, summary = $summary, words = words || $words`,
        )
        .run({
          id: chat.id,
          updated: next.updatedAt,
          summary: JSON.stringify(summarize(next)),
          words: words.length > 0 ? `\n${words.join("\n").toLowerCase()}` : "",
        });
    })();
    return { chat: next, saved };
  }

  events(chat: string, after = 0): SavedEvent[] {
    const rows = this.#db
      .query(
        "select seq, at, body from events where chat = ? and seq > ? order by seq",
      )
      .all(chat, after) as {
      seq: number;
      at: number;
      body: string;
    }[];
    return rows.map(({ seq, at, body }) => ({
      seq,
      at,
      event: readEvent(JSON.parse(body)),
    }));
  }

  /** Null when there is no such chat, or it is being deleted. */
  chat(id: string): ChatState | null {
    if (
      !this.#db
        .query("select 1 from chats where id = ? and deleting = 0")
        .get(id)
    )
      return null;
    return this.events(id).reduce(evolve, blankChat(id));
  }

  summaries({
    query = "",
    project,
    limit = 1_000_000,
  }: { query?: string; project?: string; limit?: number } = {}): ChatSummary[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = this.#db
      .query(
        `select summary from chats where deleting = 0 ${words.map(() => "and instr(words, ?) > 0").join(" ")} order by updated desc`,
      )
      .all(...words) as { summary: string }[];
    const found: ChatSummary[] = [];
    for (const row of rows) {
      const summary = readSummary(JSON.parse(row.summary));
      if (
        project &&
        summary.place?.project !== project &&
        summary.place?.name !== project
      )
        continue;
      found.push(summary);
      if (found.length >= limit) break;
    }
    return found;
  }

  /** From here on the chat is gone for everyone. Its files and events follow, even after a crash. */
  markDeleting(chat: string) {
    this.#db.query("update chats set deleting = 1 where id = ?").run(chat);
  }
  deleting(): string[] {
    return (
      this.#db.query("select id from chats where deleting = 1").all() as {
        id: string;
      }[]
    ).map(({ id }) => id);
  }
  forget(chat: string) {
    this.#db.transaction(() => {
      this.#db.query("delete from events where chat = ?").run(chat);
      this.#db.query("delete from chats where id = ?").run(chat);
    })();
  }

  settings(): Settings {
    return readSettings(this.value("settings"));
  }
  value(key: string): unknown {
    const row = this.#db
      .query("select value from settings where key = ?")
      .get(key) as { value: string } | null;
    return row ? JSON.parse(row.value) : undefined;
  }
  setValue(key: string, value: unknown) {
    this.#db
      .query(
        "insert into settings (key, value) values ($key, $value) on conflict (key) do update set value = $value",
      )
      .run({ key, value: JSON.stringify(value) });
  }

  notes(project?: string): Note[] {
    const rows = this.#db
      .query(
        "select id, project, name, body as text, at from notes order by at",
      )
      .all() as Note[];
    return project ? rows.filter((note) => note.project === project) : rows;
  }
  addNote(note: Note) {
    this.#db
      .query(
        "insert into notes (id, project, name, body, at) values ($id, $project, $name, $text, $at)",
      )
      .run({ ...note });
  }
  removeNote(id: string) {
    this.#db.query("delete from notes where id = ?").run(id);
  }
}
