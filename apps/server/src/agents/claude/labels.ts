import { basename } from "node:path";

import type { Request } from "../provider";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Says what one of Claude's own tools is doing, in words a person would use. */
export function describe(
  tool: string,
  input: Record<string, unknown>,
): { label: string; detail: string } {
  const path = text(input.file_path) || text(input.path);
  switch (tool) {
    case "Read":
      return { label: `Reading ${basename(path)}`, detail: path };
    case "Glob":
    case "Grep":
      return {
        label: `Searching for ${text(input.pattern).slice(0, 60)}`,
        detail: `${text(input.pattern)} ${path}`.trim(),
      };
    case "Bash":
      return {
        label: text(input.description) || "Running a command",
        detail: text(input.command),
      };
    case "Write":
    case "Edit":
      return { label: `Writing ${basename(path)}`, detail: path };
    case "WebFetch":
      return {
        label: `Reading ${
          text(input.url)
            .replace(/^https?:\/\//, "")
            .split("/")[0]
        }`,
        detail: text(input.url),
      };
    case "Skill":
      return {
        label: `Reading the ${text(input.skill) || text(input.command)} guide`,
        detail: JSON.stringify(input),
      };
    default:
      return { label: `Using ${tool}`, detail: JSON.stringify(input) };
  }
}

export function requestOf(
  tool: string,
  input: Record<string, unknown>,
  cwd: string,
): Request {
  const path = text(input.file_path) || text(input.path) || cwd;
  switch (tool) {
    case "Read":
    case "Glob":
    case "Grep":
      return { kind: "read", path };
    case "Write":
    case "Edit":
      return { kind: "write", path };
    case "Bash":
      return { kind: "command", command: text(input.command), cwd };
    case "WebFetch":
      return { kind: "fetch", url: text(input.url) };
    default:
      return { kind: "other", name: tool };
  }
}
