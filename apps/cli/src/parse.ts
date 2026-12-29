import {
  CliError,
  type Command,
  EXIT,
  type Flag,
  GLOBAL_FLAGS,
  type Input,
} from "./spec";

const near = (wanted: string, names: string[]) => {
  const distance = (a: string, b: string) => {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let before = row[0]!;
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const now = row[j]!;
        row[j] = Math.min(
          now + 1,
          row[j - 1]! + 1,
          before + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
        before = now;
      }
    }
    return row[b.length]!;
  };
  const [best] = names
    .map((name) => [name, distance(wanted, name)] as const)
    .sort((a, b) => a[1] - b[1]);
  return best && best[1] <= Math.max(2, wanted.length / 3) ? best[0] : null;
};

export interface Parsed {
  command: Command | null;
  /** Words that name a group, such as “chats”, when no command was given. */
  group: string;
  input: Input;
  json: boolean;
  instance: string | undefined;
  help: boolean;
}

/** Reads the command line. Flags may come before, between or after the other words, and “--” ends them. */
export function parse(argv: string[], commands: Command[]): Parsed {
  const words: string[] = [];
  const raw: { name: string; value: string | null; at: number }[] = [];
  let literal = false;
  // First find the command, so its flags are known when the rest is read.
  const names = commands.map(({ name }) => name);
  const plain = argv.filter((word) => !word.startsWith("-"));
  const command =
    [3, 2, 1]
      .map((size) =>
        commands.find(({ name }) => name === plain.slice(0, size).join(" ")),
      )
      .find(Boolean) ?? null;
  const flags = [...GLOBAL_FLAGS, ...(command?.flags ?? [])];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (literal || !word.startsWith("-") || word === "-") {
      words.push(word);
      continue;
    }
    if (word === "--") {
      literal = true;
      continue;
    }
    const [name = "", inline] =
      word === "-h" ? ["help"] : word.replace(/^--?/, "").split(/=(.*)/s);
    const flag = flags.find((each) => each.name === name);
    if (!flag) {
      if (!command) continue;
      const hint = near(
        name,
        flags.map((each) => each.name),
      );
      throw new CliError(
        `${command.name} has no flag --${name}.`,
        EXIT.usage,
        hint
          ? `Did you mean --${hint}?`
          : `See “chat-studio ${command.name} --help”.`,
      );
    }
    if (!flag.value) {
      if (inline !== undefined)
        throw new CliError(`--${name} takes no value.`, EXIT.usage);
      raw.push({ name, value: null, at: i });
      continue;
    }
    const value = inline ?? argv[++i];
    if (value === undefined || (inline === undefined && value.startsWith("--")))
      throw new CliError(`--${name} needs a value: ${flag.value}.`, EXIT.usage);
    raw.push({ name, value, at: i });
  }
  const read: Input["flags"] = {};
  for (const { name, value } of raw) read[name] = value ?? true;
  const { json, help, instance, ...own } = read;
  const base = {
    json: json === true,
    help: help === true,
    instance: typeof instance === "string" ? instance : undefined,
  };
  if (!command) {
    const group = words[0] ?? "";
    const isGroup = names.some((name) => name.startsWith(`${group} `));
    if (words.length > 0 && !(isGroup && words.length === 1) && !base.help) {
      const wanted = words.slice(0, 2).join(" ");
      const hint = near(wanted, names) ?? near(words[0]!, names);
      throw new CliError(
        `There is no command “${wanted}”.`,
        EXIT.usage,
        hint
          ? `Did you mean “chat-studio ${hint}”?`
          : "See “chat-studio --help”.",
      );
    }
    return {
      ...base,
      command: null,
      group: isGroup ? group : "",
      input: { args: {}, flags: {} },
    };
  }
  // A flag value can look like a command word, so take the command's own words from the front.
  const rest = words.slice(command.name.split(" ").length);
  const args: Record<string, string> = {};
  if (!base.help) {
    for (const argument of command.args ?? []) {
      const value = argument.rest ? rest.splice(0).join(" ") : rest.shift();
      if (value) args[argument.name] = value;
      else if (!argument.optional)
        throw new CliError(
          `${command.name} needs ${argument.name === "text" ? "a text" : `a ${argument.name}`}: ${argument.summary.charAt(0).toLowerCase()}${argument.summary.slice(1)}.`,
          EXIT.usage,
          `Example: ${command.examples[0]}`,
        );
    }
    if (rest.length > 0)
      throw new CliError(
        `${command.name} does not know what to do with “${rest.join(" ")}”.`,
        EXIT.usage,
        `See “chat-studio ${command.name} --help”.`,
      );
    for (const flag of (command.flags ?? []).filter(isNumber)) {
      const value = own[flag.name];
      if (value !== undefined && !/^\d+$/.test(String(value)))
        throw new CliError(`--${flag.name} needs a number.`, EXIT.usage);
    }
  }
  return { ...base, command, group: "", input: { args, flags: own } };
}

const isNumber = (flag: Flag) => flag.value === "<n>";
