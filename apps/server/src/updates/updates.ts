import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Release, UpdateStatus } from "@chat-studio/contracts";
import { Option, Schema } from "effect";

import app from "../../../../package.json" with { type: "json" };
import { VERSION } from "../instance/instance";
import type { Log } from "../log";
import { APP_ROOT, PACKAGED } from "../os/resolver";
import { messageOf, Refusal } from "../refusal";
import { readNotes } from "./notes";

const REPOSITORY = /github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
  app.repository.url,
)![1]!;
const RELEASES = `https://github.com/${REPOSITORY}/releases`;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Someone who comes back after a year does not read every version in a small window. */
const MOST_RELEASES = 5;

const Published = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  published_at: Schema.NullOr(Schema.String),
  body: Schema.NullOr(Schema.String),
});
const readPublished = Schema.decodeUnknownOption(Published);

/** Every finished version after this one, newest first. An entry we cannot read is left out, not the whole list. */
export function releasesAfter(version: string, answer: unknown): Release[] {
  if (!Array.isArray(answer))
    throw new Refusal("GitHub sent something that is not a list of versions.");
  return answer
    .flatMap((each): Release[] => {
      const read = Option.getOrNull(readPublished(each));
      const found = /^v?(\d+\.\d+\.\d+)$/.exec(read?.tag_name ?? "")?.[1];
      if (!read || !found || read.draft || read.prerelease) return [];
      if (Bun.semver.order(found, version) <= 0) return [];
      const at = Date.parse(read.published_at ?? "");
      return [
        {
          version: found,
          publishedAt: Number.isNaN(at) ? null : at,
          url: `${RELEASES}/tag/${read.tag_name}`,
          ...readNotes(read.body ?? ""),
        },
      ];
    })
    .toSorted((a, b) => Bun.semver.order(b.version, a.version));
}

/** The package manager is clear from the folder it put the package in. */
export function commandFor(root: string, installed: boolean): string {
  const open = "chat-studio open";
  if (/\/_npx\/|\/bunx-/.test(root)) return `bunx chat-studio@latest open`;
  if (installed) return open;
  const add = /\/\.?pnpm\//.test(root)
    ? "pnpm add -g"
    : /\/install\/global\//.test(root)
      ? "bun add -g"
      : "npm install -g";
  return `${add} chat-studio@latest && ${open}`;
}

/** The version in the folder of the package. After an update it is newer than the one that runs. */
function versionIn(root: string): string | null {
  try {
    const { version } = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    ) as { version?: unknown };
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

export interface UpdateOptions {
  /** Where the list of versions is. */
  feed?: string;
  version?: string;
  root?: string;
  /** False in a checkout, which updates with Git. */
  works?: boolean;
}

/** Knows whether there is a newer version, and what is new in it. It never installs anything. */
export class Updates {
  readonly #feed: string;
  readonly #version: string;
  readonly #root: string;
  readonly #works: boolean;
  readonly #abort = new AbortController();
  readonly #timer: ReturnType<typeof setInterval>;
  #releases: Release[] = [];
  #checkedAt: number | null = null;
  #problem: string | null = null;
  #checking: Promise<void> | null = null;

  constructor(
    {
      feed = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`,
      version = VERSION,
      root = APP_ROOT,
      works = PACKAGED,
    }: UpdateOptions,
    readonly log: Log,
    /** Whether the person wants it to look by itself. */
    readonly wanted: () => boolean,
    readonly changed: () => void,
  ) {
    this.#feed = feed;
    this.#version = version;
    this.#root = root;
    this.#works = works;
    // A sleeping computer stops a long timer, so a short one asks how long ago the last check was.
    // It also tries again an hour after a check that failed.
    this.#timer = setInterval(() => this.lookIfDue(), HOUR);
    this.lookIfDue();
  }

  lookIfDue() {
    if (!this.#works || !this.wanted()) return;
    if (this.#checkedAt === null || Date.now() - this.#checkedAt >= DAY)
      void this.#look();
  }

  async status(refresh = false): Promise<UpdateStatus> {
    if (refresh && this.#works) await this.#look();
    const newest = this.#releases[0];
    const here = versionIn(this.#root);
    const installed =
      newest !== undefined &&
      here !== null &&
      Bun.semver.order(here, newest.version) >= 0;
    return {
      version: this.#version,
      works: this.#works,
      available: newest
        ? {
            version: newest.version,
            releases: this.#releases.slice(0, MOST_RELEASES),
            more: this.#releases.length > MOST_RELEASES,
            installed,
            command: commandFor(this.#root, installed),
          }
        : null,
      releasesUrl: RELEASES,
      checkedAt: this.#checkedAt,
      problem: this.#problem,
    };
  }

  /** Asking twice at once is one request. */
  #look(): Promise<void> {
    this.#checking ??= this.#ask()
      .then(
        (releases) => {
          this.#releases = releases;
          this.#checkedAt = Date.now();
          this.#problem = null;
        },
        (error: unknown) => {
          if (this.#abort.signal.aborted) return;
          // What an earlier check found is still true.
          this.#problem =
            error instanceof Refusal
              ? error.message
              : "GitHub could not be reached. Check your internet connection.";
          this.log.info("Could not look for updates", {
            error: messageOf(error),
          });
        },
      )
      .finally(() => {
        this.#checking = null;
        if (!this.#abort.signal.aborted) this.changed();
      });
    return this.#checking;
  }

  async #ask(): Promise<Release[]> {
    const response = await fetch(this.#feed, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "chat-studio",
      },
      signal: AbortSignal.any([
        this.#abort.signal,
        AbortSignal.timeout(15_000),
      ]),
    });
    if (response.status === 403 || response.status === 429)
      throw new Refusal(
        "GitHub answers only so many questions an hour from one network. Try again later.",
      );
    if (!response.ok)
      throw new Refusal(`GitHub answered ${response.status}. Try again later.`);
    const answer: unknown = await response.json().catch((error: unknown) => {
      // A hotel's sign-in page answers in the place of GitHub.
      if (error instanceof SyntaxError)
        throw new Refusal(
          "Something else answered in the place of GitHub. Your network may want you to sign in.",
        );
      throw error;
    });
    return releasesAfter(this.#version, answer);
  }

  close() {
    clearInterval(this.#timer);
    this.#abort.abort();
  }
}
