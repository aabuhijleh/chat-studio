import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";

import type { LogEntry } from "@chat-studio/contracts";

const MAX_BYTES = 10 * 1024 * 1024;
const KEY =
  /key|token|secret|password|passwd|authorization|cookie|credential|session_?id/i;
/** A value as a shell or JSON writes it. In quotes it can hold spaces. */
const VALUE = String.raw`(?:"(?:\\.|[^"\\])*"?|'[^']*'?|[^\s"']+)`;
const rule = (
  before: string,
  value = VALUE,
  flags = "gi",
): [RegExp, string] => [new RegExp(`(${before})${value}`, flags), "$1[secret]"];
const VALUES: [RegExp, string][] = [
  [
    /\b(sk|pk|rk|ghp|gho|ghs|xox[abprs]|AKIA|ASIA)[-_A-Za-z0-9]{8,}/g,
    "[secret]",
  ],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, "[secret]"],
  // A header goes on to the end of its line, or to the quote around it.
  rule(
    String.raw`\b(?:(?:proxy-)?authorization|(?:set-)?cookie|x-[\w-]*(?:key|token|secret|auth)[\w-]*)["']?\s*:\s*["']?`,
    String.raw`[^"'\n]+`,
  ),
  [/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, "$1 [secret]"],
  // Up to the last “@”, because a password can hold one too.
  rule(
    String.raw`[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']*:`,
    String.raw`[^\s/"']+(?=@)`,
  ),
  // NAME_KEY=value and NAME_PWD=value, as programs get them from a shell.
  rule(
    String.raw`\b[A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASS|PWD|CREDENTIALS?)[A-Z0-9_]*=`,
    VALUE,
    "g",
  ),
  // --password value, redis-cli -a value, mysql -pvalue, curl -b value, curl -u name:value
  rule(
    String.raw`--?(?:password|passwd|pass|pwd|token|secret|api-?key)(?:=|\s+(?!-))`,
  ),
  rule(String.raw`\b(?:redis|valkey)-cli\b[^|;&]*\s-a\s*`),
  rule(String.raw`\b(?:mysql\w*|mariadb)\b[^|;&]*\s-p`),
  rule(String.raw`\bcurl\b[^|;&]*\s(?:-b|--cookie)[ =]*`),
  rule(String.raw`\s(?:-u|--user)[ =]*"[^\s:"]+:`, '[^"]+'),
  rule(String.raw`\s(?:-u|--user)[ =]*'[^\s:']+:`, "[^']+"),
  rule(String.raw`\s(?:-u|--user)[ =]*[^\s:"']+:`),
  rule(
    String.raw`[?&](?:token|key|code|sig|signature|auth|access_token|state)=`,
    String.raw`[^&\s"']+`,
  ),
  rule(
    String.raw`(?:pass(?:word|wd)?|token|secret|api[-_]?key)["']?\s*[=:]\s*`,
    String.raw`(?:"(?:\\.|[^"\\])*"?|'[^']*'?|[^\s"'&,;]{3,})`,
  ),
];

/** Takes secrets out of a value before it is written anywhere. */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    let text = value.length > 4000 ? `${value.slice(0, 4000)}…` : value;
    for (const [pattern, safe] of VALUES) text = text.replace(pattern, safe);
    return text;
  }
  if (value instanceof Error) return redact(`${value.name}: ${value.message}`);
  if (typeof value !== "object" || value === null) return value;
  if (depth > 5) return "…";
  if (Array.isArray(value))
    return value.slice(0, 50).map((item) => redact(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [
      name,
      KEY.test(name) && typeof item !== "boolean" && item !== null
        ? "[secret]"
        : redact(item, depth + 1),
    ]),
  );
}

export interface Log {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  /** The same log, with this chat on every line. */
  for(chat: string): Log;
}

/** One JSON line per entry. A full file is put aside, and old ones are deleted. */
export class LogFile {
  readonly #current: string;
  #size: number;

  constructor(readonly folder: string) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.#current = join(folder, "chat-studio.jsonl");
    this.#size = existsSync(this.#current) ? statSync(this.#current).size : 0;
  }

  write(
    level: LogEntry["level"],
    message: string,
    data?: Record<string, unknown>,
    chat?: string,
  ) {
    const entry: LogEntry = {
      at: new Date().toISOString(),
      level,
      message: redact(message) as string,
      ...(chat && { chat }),
      ...(data && { data: redact(data) as Record<string, unknown> }),
    };
    const line = `${JSON.stringify(entry)}\n`;
    if (this.#size + line.length > MAX_BYTES) this.#rotate();
    try {
      appendFileSync(this.#current, line, { mode: 0o600 });
      this.#size += line.length;
    } catch {
      // A full disk must not stop the app because it cannot write about it.
    }
  }

  #rotate() {
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    renameSync(this.#current, join(this.folder, `chat-studio-${stamp}.jsonl`));
    this.#size = 0;
  }

  /** Deletes put-aside files that are older than you asked to keep. */
  prune(days: number) {
    const limit = Date.now() - days * 86_400_000;
    if (this.#size > 0 && statSync(this.#current).birthtimeMs < limit)
      this.#rotate();
    for (const name of readdirSync(this.folder)) {
      const file = join(this.folder, name);
      if (
        /^chat-studio-.+\.jsonl$/.test(name) &&
        statSync(file).mtimeMs < limit
      )
        unlinkSync(file);
    }
  }

  logger(chat?: string): Log {
    const at =
      (level: LogEntry["level"]) =>
      (message: string, data?: Record<string, unknown>) =>
        this.write(level, message, data, chat);
    return {
      debug: at("debug"),
      info: at("info"),
      warn: at("warn"),
      error: at("error"),
      for: (id) => this.logger(id),
    };
  }
}

const RANK = { debug: 0, info: 1, warn: 2, error: 3 } as const;

/** Reads back the newest lines that match, oldest first. Works while another process writes. */
export async function readLog(
  folder: string,
  {
    chat,
    level = "info",
    limit = 200,
    after,
  }: {
    chat?: string;
    level?: LogEntry["level"];
    limit?: number;
    after?: string;
  },
): Promise<LogEntry[]> {
  if (!existsSync(folder)) return [];
  const files = readdirSync(folder)
    .filter((name) => /^chat-studio(-.+)?\.jsonl$/.test(name))
    // The current file has no date in its name and holds the newest lines.
    .sort(
      (a, b) =>
        Number(a === "chat-studio.jsonl") - Number(b === "chat-studio.jsonl") ||
        a.localeCompare(b),
    )
    .reverse();
  const found: LogEntry[] = [];
  for (const name of files) {
    const lines = (await Bun.file(join(folder, name)).text()).split("\n");
    for (let i = lines.length - 1; i >= 0 && found.length < limit; i--) {
      if (!lines[i]) continue;
      let entry: LogEntry;
      try {
        entry = JSON.parse(lines[i]!) as LogEntry;
      } catch {
        continue; // A line cut short by a crash.
      }
      if (after && entry.at <= after) return found.reverse();
      if (RANK[entry.level] < RANK[level] || (chat && entry.chat !== chat))
        continue;
      found.push(entry);
    }
    if (found.length >= limit) break;
  }
  return found.reverse();
}
