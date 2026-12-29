#!/usr/bin/env bun
import { VERSION } from "@chat-studio/server/instance";

import { COMMANDS } from "./commands";
import { Context } from "./context";
import { helpFor, overview } from "./help";
import { styleFor, wantsColor } from "./output";
import { type Parsed, parse } from "./parse";
import { CliError, EXIT } from "./spec";

const typed = process.argv.slice(2);
// “chat-studio help open” is what many people try first.
const argv = typed[0] === "help" ? [...typed.slice(1), "--help"] : typed;
// Known before anything can go wrong, so an error has the right form too.
const json = argv.includes("--json");
const style = styleFor(!json && wantsColor(process.stdout));

async function run(): Promise<number> {
  if (argv.length === 1 && ["--version", "-v"].includes(argv[0]!)) {
    process.stdout.write(`${VERSION}\n`);
    return EXIT.ok;
  }
  const parsed: Parsed = parse(argv, COMMANDS);
  const { command, input, help, group, instance } = parsed;
  if (!command || help) {
    const text = command
      ? helpFor(command, style)
      : overview(COMMANDS, style, group);
    process.stdout.write(
      json ? `${JSON.stringify({ help: text })}\n` : `${text}\n`,
    );
    return EXIT.ok;
  }
  const context = new Context(json, instance);
  try {
    const output = await command.run(input, context);
    process.stdout.write(
      `${json ? JSON.stringify(output) : command.show(output, context)}\n`,
    );
    return EXIT.ok;
  } finally {
    context.close();
  }
}

// A reader such as “head” may stop early. That is not an error.
process.stdout.on("error", () => process.exit(EXIT.ok));
process.on("SIGINT", () => process.exit(130));

let code: number;
try {
  code = await run();
} catch (error) {
  const known = error instanceof CliError;
  code = known ? error.exit : EXIT.failed;
  const message = error instanceof Error ? error.message : String(error);
  const hint = known ? (error.hint ?? null) : null;
  if (json)
    process.stdout.write(
      `${JSON.stringify({ error: { message, hint, code } })}\n`,
    );
  else {
    const paint = styleFor(wantsColor(process.stderr));
    process.stderr.write(
      `${paint.red("✗")} ${message}\n${hint ? `  ${paint.dim(hint)}\n` : ""}`,
    );
  }
}
process.exitCode = code;
