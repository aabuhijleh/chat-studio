import { Schema } from "effect";

const { Struct, String: Text, Finite, NullOr, Boolean: Flag } = Schema;

export const CHANGE_KINDS = {
  breaking: "Needs your attention",
  new: "New",
  fixed: "Fixed",
  other: "Also changed",
} as const;
export type ChangeKind = keyof typeof CHANGE_KINDS;

export const Release = Struct({
  version: Text,
  /** Null when GitHub gives no date we can read. */
  publishedAt: NullOr(Finite),
  url: Text,
  /** Plain text, the most important first. A long list is cut. */
  changes: Schema.Array(
    Struct({
      kind: Schema.Literals(["breaking", "new", "fixed", "other"]),
      text: Text,
    }),
  ),
  /** How many changes there are before the list is cut. */
  total: Finite,
});
export type Release = typeof Release.Type;

export const UpdateStatus = Struct({
  /** The version that runs now. */
  version: Text,
  /** False when it runs from its source code, which updates with Git. */
  works: Flag,
  available: NullOr(
    Struct({
      version: Text,
      /** Every version after the one that runs, newest first. Never empty. */
      releases: Schema.Array(Release),
      /** There are older ones too, and only GitHub shows them. */
      more: Flag,
      /** Its files are here already, and only a restart is missing. */
      installed: Flag,
      /** What to run in a terminal. */
      command: Text,
    }),
  ),
  releasesUrl: Text,
  /** The last time GitHub answered. */
  checkedAt: NullOr(Finite),
  /** Why the last check did not work. */
  problem: NullOr(Text),
});
export type UpdateStatus = typeof UpdateStatus.Type;
