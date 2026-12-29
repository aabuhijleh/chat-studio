import { Schema } from "effect";

export const FILE_KINDS = [
  "image",
  "video",
  "audio",
  "pdf",
  "text",
  "file",
] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** A file you added to a message. Its bytes live in the chat's own folder. */
export const Attachment = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  size: Schema.Finite,
  type: Schema.String,
  kind: Schema.Literals(FILE_KINDS),
  /** The start of a text file, for its card. */
  excerpt: Schema.optionalKey(Schema.String),
});
export type Attachment = typeof Attachment.Type;

export const MAX_FILES = 10;
export const MAX_BYTES = 200 * 1024 * 1024;

const TEXT =
  /\.(txt|md|mdx|csv|tsv|json|jsonl|ya?ml|toml|xml|html?|css|scss|[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|sh|zsh|sql|graphql|log|srt|vtt|diff|patch|svg)$/i;

export function kindOf({
  name,
  type,
}: {
  name: string;
  type: string;
}): FileKind {
  // An SVG can run scripts when it is opened, so it is shown as text.
  if (type.startsWith("image/svg")) return "text";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "pdf";
  if (
    type.startsWith("text/") ||
    type === "application/json" ||
    TEXT.test(name)
  )
    return "text";
  return "file";
}

export const formatSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 ** 2
      ? `${Math.round(bytes / 1024)} KB`
      : bytes < 1024 ** 3
        ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
        : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

export const extensionOf = (name: string) =>
  name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
