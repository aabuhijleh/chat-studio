import { Schema } from "effect";

import type { Style } from "./output";
import { type Command, EXIT, type Flag, GLOBAL_FLAGS } from "./spec";

const usage = (command: Command) =>
  [
    "chat-studio",
    command.name,
    ...(command.args ?? []).map(({ name, optional, rest }) =>
      optional ? `[${name}]` : `<${name}>${rest ? "…" : ""}`,
    ),
    ...(command.flags?.length ? ["[flags]"] : []),
  ].join(" ");
const flagName = ({ name, value }: Flag) =>
  `--${name}${value ? ` ${value}` : ""}`;
const pairs = (rows: [string, string][], style: Style) => {
  const size = Math.max(...rows.map(([name]) => name.length));
  return rows
    .map(([name, text]) => `  ${style.bold(name.padEnd(size))}  ${text}`)
    .join("\n");
};

export function overview(
  commands: Command[],
  style: Style,
  group = "",
): string {
  const shown = commands.filter(
    ({ name }) => !group || name.startsWith(`${group} `),
  );
  return [
    style.bold("Chat Studio"),
    "Ask for a video in a chat. An agent records your app or draws an animation.",
    "",
    style.dim("Commands"),
    pairs(
      shown.map((command) => [command.name, command.summary]),
      style,
    ),
    "",
    style.dim("For every command"),
    pairs(
      GLOBAL_FLAGS.map((flag) => [flagName(flag), flag.summary]),
      style,
    ),
    "",
    style.dim("Exit codes"),
    pairs(
      Object.entries(EXIT).map(([name, code]) => [
        String(code),
        EXIT_WORDS[name as keyof typeof EXIT].replaceAll("`", ""),
      ]),
      style,
    ),
    "",
    `See one command with ${style.bold("chat-studio <command> --help")}, and the version with ${style.bold("chat-studio --version")}.`,
  ].join("\n");
}

/** The JSON a command prints, as TypeScript people and agents can read. */
export function shapeOf(schema: Schema.Constraint): string {
  const { schema: json, definitions } = Schema.toJsonSchemaDocument(schema) as {
    schema: Json;
    definitions: Record<string, Json>;
  };
  const render = (node: Json, indent: string, depth: number): string => {
    if (node.$ref)
      return render(
        definitions[node.$ref.split("/").at(-1)!] ?? {},
        indent,
        depth,
      );
    if (node.anyOf)
      return [
        ...new Set(node.anyOf.map((each) => render(each, indent, depth))),
      ].join(" | ");
    if (node.enum)
      return node.enum.map((value) => JSON.stringify(value)).join(" | ");
    if (node.type === "array") {
      const inner = render(node.items ?? {}, indent, depth);
      return /[ |]/.test(inner) && !inner.startsWith("{")
        ? `(${inner})[]`
        : `${inner}[]`;
    }
    if (node.type === "object") {
      if (!node.properties) return "{ [name: string]: unknown }";
      const next = `${indent}  `;
      return `{\n${Object.entries(node.properties)
        .map(
          ([name, value]) =>
            `${next}${name}${node.required?.includes(name) ? "" : "?"}: ${render(value, next, depth + 1)}`,
        )
        .join("\n")}\n${indent}}`;
    }
    return node.type === "integer" ? "number" : (node.type ?? "unknown");
  };
  return render(json, "", 0);
}
interface Json {
  $ref?: string;
  anyOf?: Json[];
  enum?: unknown[];
  type?: string;
  items?: Json;
  properties?: Record<string, Json>;
  required?: string[];
}

export function helpFor(command: Command, style: Style): string {
  const args = (command.args ?? []).map(
    ({ name, summary }): [string, string] => [name, summary],
  );
  const flags = [...(command.flags ?? []), ...GLOBAL_FLAGS].map(
    (flag): [string, string] => [flagName(flag), flag.summary],
  );
  return [
    style.bold(command.summary),
    ...(command.detail ? ["", command.detail] : []),
    "",
    style.dim("Usage"),
    `  ${usage(command)}`,
    ...(args.length ? ["", style.dim("Words"), pairs(args, style)] : []),
    "",
    style.dim("Flags"),
    pairs(flags, style),
    "",
    style.dim("Examples"),
    ...command.examples.map((example) => `  ${example}`),
    "",
    style.dim("With --json"),
    shapeOf(command.output)
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n"),
    "",
    command.offline
      ? "Works while the app is closed."
      : ["open", "stop"].includes(command.name)
        ? `Exit code ${EXIT.ok} means it worked.`
        : `Needs the app to run, and ends with ${EXIT.closed} if it does not. Start it with “chat-studio open”.`,
  ].join("\n");
}

const EXIT_WORDS: Record<keyof typeof EXIT, string> = {
  ok: "It worked",
  failed: "It did not work",
  usage: "The command was wrong",
  missing: "There is no such chat, video, setting or instance",
  closed: "Chat Studio is not running, and this command needs it",
  unconfirmed: "It needs a yes. Add `--yes`",
};

/** The page about the CLI in the user docs. */
export function markdown(commands: Command[]): string {
  return [
    "Every command works for a person at a terminal and for a program. A person gets tables and color. A program adds `--json` and gets one JSON value on standard output and nothing else.",
    "",
    "The command acts on the Chat Studio that you installed. In the source code of Chat Studio, `bun run chat-studio` acts on the worktree you are in. Use `--instance` for another one.",
    "",
    "## Commands",
    "",
    "| Command | What it does | While the app is closed |",
    "| --- | --- | --- |",
    ...commands.map(
      (command) =>
        `| [\`${command.name}\`](#${command.name.replaceAll(" ", "-")}) | ${command.summary} | ${command.offline || ["open", "stop"].includes(command.name) ? "Yes" : "No"} |`,
    ),
    "",
    "## Exit codes",
    "",
    "| Code | Meaning |",
    "| --- | --- |",
    ...Object.entries(EXIT).map(
      ([name, code]) =>
        `| ${code} | ${EXIT_WORDS[name as keyof typeof EXIT]} |`,
    ),
    "",
    'When a command fails with `--json`, it prints `{ "error": { "message": string, "hint": string | null, "code": number } }`.',
    "",
    ...commands.flatMap((command) => [
      `## ${command.name}`,
      "",
      `${command.summary}.${command.detail ? ` ${command.detail}` : ""}`,
      "",
      "```sh",
      usage(command),
      "```",
      ...(command.args?.length || command.flags?.length
        ? [
            "",
            "| Word or flag | What it means |",
            "| --- | --- |",
            ...(command.args ?? []).map(
              ({ name, summary }) => `| \`${name}\` | ${summary} |`,
            ),
            ...(command.flags ?? []).map(
              (flag) =>
                `| \`${flagName(flag).replaceAll("|", "\\|")}\` | ${flag.summary} |`,
            ),
          ]
        : []),
      "",
      "Examples:",
      "",
      "```sh",
      ...command.examples,
      "```",
      "",
      "<details><summary>JSON output</summary>",
      "",
      "```ts",
      shapeOf(command.output),
      "```",
      "",
      "</details>",
      "",
    ]),
  ].join("\n");
}
