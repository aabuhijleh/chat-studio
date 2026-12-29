import { reachOf, SHARED } from "./guard";

export type CommandVerdict =
  { allow: true } | { allow: false; reason: string } | { ask: string };

const REFUSED: [RegExp, string][] = [
  [
    /\b(sudo|doas|su)\s/,
    "Chat Studio never runs anything with administrator rights.",
  ],
  [
    /\bgit\s+(-\S+\s+(\S+\s+)?)*(push|commit|checkout|switch|reset|restore|stash(?!\s+(list|show))|clean|rebase|merge|pull|cherry-pick|revert|tag(?!\s*($|[|;&)]|-l|--list|-n|--contains|--points-at|--sort))|branch\s+-[dD]|worktree\s+(add|remove|move|prune))\b/,
    "Do not change the project's Git state. Read it with status, log, show or diff.",
  ],
  [
    /\bgh\s+(pr|issue|release|repo|workflow|run|secret)\s+(create|merge|close|edit|delete|comment|review|rerun|set|upload|run|enable|disable)\b|\bgh\s+api\b.*(-X|--method)\s*(POST|PUT|PATCH|DELETE)/i,
    "Do not change anything on GitHub.",
  ],
  [/\b(npm|pnpm|yarn|bun)\s+publish\b/, "Do not publish packages."],
  [
    /\b(kubectl|helm)\s+(\S+\s+)*(apply|create|delete|edit|patch|replace|scale|rollout|install|upgrade|uninstall|exec)\b/,
    "Do not change a cluster.",
  ],
  [
    /\b(terraform|tofu|pulumi)\s+(apply|destroy|import|up)\b|\b(vercel|netlify|fly|flyctl|heroku|railway|wrangler)\s+(\S+\s+)*(deploy|publish|up|--prod|pg:\S+)(\s|$)|\bsupabase\s+db\s+push\b/,
    "Do not deploy anything, and do not change a hosted database.",
  ],
  [
    /\baws\s+(\S+\s+)*(put|delete|create|update|cp|mv|rm|sync|start|stop|terminate|run|send|publish|invoke)[\w-]*/,
    "Do not change anything in a cloud account.",
  ],
  [/\b(ssh|scp|sftp)\s/, "Do not open other computers."],
  [
    /\bsecurity\s+(find|dump|export|add|delete|unlock|-i)|\bsecret-tool\b|chat-studio\/keys\b/,
    "Do not touch the person's saved keys.",
  ],
  [
    /\b(pkill|killall)\b|\bkill\s+-?\d*\s*\$\(/,
    "Do not end programs by name: some belong to the person. Use stop_app for an app you started.",
  ],
  [
    /\brm\s+(-\w+\s+)*(\/|~|\$HOME)\/?(\s|$)/,
    "Do not delete whole folders of the person's files.",
  ],
  [
    /\b(open|osascript|xdg-open)\s+(-|["'/~A-Za-z])|\b(explorer|powershell|pwsh|cmd)\.exe\b/,
    "Do not open windows on the person's screen. Use open_window.",
  ],
];

/** One program in a command line. */
interface Program {
  /** Everything, with the settings in front, such as “PGHOST=… psql”. */
  words: string[];
  /** From the program's own name on. Empty when there are only settings. */
  run: string[];
  /** Gets words or input that nobody can see here: from a file, or from the program before it. */
  fed: boolean;
}

const IN_FRONT = /^([A-Za-z_]\w*=.*|env|command|exec|time|nohup|xargs|-.*)$/s;

/** Splits a command line as a shell does: quotes hold words together, and signs such as “|” and “;” end a program. */
function programsIn(command: string): Program[] {
  const programs: Program[] = [];
  let words: string[] = [];
  let word: string | null = null;
  let quote = "";
  let fed = false;
  const add = (text: string) => {
    word = (word ?? "") + text;
  };
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endProgram = (pipe: boolean) => {
    endWord();
    const first = words.findIndex((each) => !IN_FRONT.test(each));
    if (words.length > 0)
      programs.push({
        words,
        run: first < 0 ? [] : words.slice(first),
        fed: fed || words.includes("xargs"),
      });
    words = [];
    fed = pipe;
  };
  for (let i = 0; i < command.length; i++) {
    const sign = command[i]!;
    if (quote) {
      if (sign === quote) quote = "";
      else if (sign === "\\" && quote === '"') add(command[++i] ?? "");
      else add(sign);
    } else if (sign === "'" || sign === '"') {
      quote = sign;
      add("");
    } else if (sign === "\\") {
      const next = command[++i] ?? "";
      if (next !== "\n") add(next);
    } else if (/[|;&\n]/.test(sign)) {
      const twice = command[i + 1] === sign;
      if (twice) i++;
      endProgram(sign === "|" && !twice);
    } else if (/[()`]/.test(sign)) {
      // “$(” starts a program of its own. The dollar sign stays, and says that the word is not known.
      endProgram(false);
    } else if (sign === "<") {
      endWord();
      fed = true;
    } else if (/\s/.test(sign)) endWord();
    else add(sign);
  }
  endProgram(false);
  // “bash -c '…'” holds a command line of its own.
  return programs.flatMap((program) => {
    const shell = program.run.findIndex((each) =>
      /^(ba|z|da)?sh$/.test(nameOf(each)),
    );
    const flag = program.run.findIndex(
      (each, i) => shell >= 0 && i > shell && /^-\w*c$/.test(each),
    );
    return flag > 0
      ? [program, ...programsIn(program.run[flag + 1] ?? "")]
      : [program];
  });
}

const nameOf = (word: string) => word.split("/").at(-1) ?? "";

/** Values of an option: after it, after “=”, or for a short one directly behind the letter. */
const valuesOf = (words: string[], long: RegExp, short: string): string[] =>
  words.flatMap((word, i) => {
    const [name = "", ...given] = word.split("=");
    if (name.startsWith("--"))
      return long.test(name.slice(2))
        ? [given.length > 0 ? given.join("=") : (words[i + 1] ?? "")]
        : [];
    if (!word.startsWith(`-${short}`)) return [];
    return [word.slice(2).replace(/^=/, "") || (words[i + 1] ?? "")];
  });

/** The host in “https://name:password@host:80/path” or in “host:80/path”. */
const hostOf = (address: string): string =>
  (
    /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]*@)?(\[[^\]]+\]|[^:/?#]*)/i.exec(
      address,
    )?.[1] ?? ""
  ).toLowerCase();

const DATABASES =
  /^(mysql|mariadb|mysqladmin|mysqlimport|psql|pg_restore|dropdb|createdb|redis-cli|valkey-cli|mongo|mongosh|mongorestore|mongoimport|sqlcmd|clickhouse|clickhouse-client|cqlsh)$/;
const DATABASE_ADDRESS =
  /\b(?:mysql2?|mariadb|postgres(?:ql)?|mongodb|rediss?|mssql|sqlserver|clickhouse|amqps?)(?:\+\w+)*:\/\/[^\s"']+/gi;
const DATABASE_SETTING =
  /^\w*(DATABASE|DB|MYSQL|MARIADB|PG|POSTGRES|MONGO|REDIS)\w*(URL|URI|HOST|DSN|SERVER)$/i;
/** Programs that only look, so a name in their words is only text. */
const LOOKS =
  /^(cat|bat|less|more|head|tail|grep|egrep|rg|ag|ls|find|fd|echo|printf|git|gh|jq|sed|awk|cut|tr|sort|wc|diff|test|\[|which|type|stat|file|tree)$/;
/** Scripts that projects and their tools have for changing a database. */
const SCRIPT =
  /(^|[\s:/_-])(migrate|migrations?:(run|up)|loaddata|seed|flushall|sqlflush|db[: -](push|reset|drop|setup|create|migrate|seed|wipe)|drizzle-kit push|alembic (upgrade|downgrade))($|[\s:_-])/i;

const isDatabase = ({ run }: Program) =>
  run.some((word) => DATABASES.test(nameOf(word)));

/** The hosts that a program changes something on, as far as it names them. Null when it changes nothing. */
function changeOf({ run, fed }: Program): string[] | null {
  const name = nameOf(run[0] ?? "");
  if (!name || LOOKS.test(name)) return null;
  // Also in the middle, as in “docker compose exec db mysql …”.
  const at = run.findIndex((word) => DATABASES.test(nameOf(word)));
  if (at >= 0) return databaseChange(nameOf(run[at]!), run.slice(at + 1), fed);
  if (name === "curl") return curlChange(run.slice(1));
  if (name === "wget") return wgetChange(run.slice(1));
  if (/^(https?|xhs?)$/.test(name)) return httpieChange(run.slice(1));
  // Words with spaces are messages and questions, not names of scripts.
  return SCRIPT.test(run.filter((word) => !/\s/.test(word)).join(" "))
    ? []
    : null;
}

const SQL_READ = /^\s*(select|show|describe|desc|explain|use|\\d\S*|\\l)\b/i;
const SQL_CHANGE =
  /\b(insert|update|delete|drop|truncate|alter|create|replace|grant|revoke|call|vacuum|outfile|dumpfile)\b/i;
const REDIS_READ =
  /^(get|mget|hget|hgetall|hmget|keys|scan|ttl|type|exists|info|ping|llen|lrange|smembers|sismember|zrange|zscore|dbsize|strlen)$/i;
const MONGO_CHANGE =
  /\b(drop|delete|remove|update|insert|replace|rename|create|bulk|save)\w*\s*\(/i;

/** A database program changes something, unless every question it gets is seen to be only a question. */
function databaseChange(
  program: string,
  rest: string[],
  fed: boolean,
): string[] | null {
  const hosts = [
    ...valuesOf(
      rest,
      /^(host|hostname|server|uri)$/,
      program === "sqlcmd" ? "S" : "h",
    ),
    ...rest.flatMap((word) => /(?:^|\s)host=(\S+)/.exec(word)?.[1] ?? []),
    // An address, or a setting that holds one.
    ...rest.filter((word) =>
      /:\/\/|^\$\{?\w*(URL|URI|DSN|CONN\w*)\}?$/i.test(word),
    ),
    // mongosh takes “host/database” as a plain word.
    ...(program.startsWith("mongo")
      ? rest.filter((word) => /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\w*)?$/.test(word))
      : []),
  ].map(hostOf);
  if (fed) return hosts;
  if (/^(redis|valkey)-cli$/.test(program)) {
    const command = rest.find(
      (word, i) =>
        !word.startsWith("-") && !/^-[hpnauri]$/.test(rest[i - 1] ?? ""),
    );
    return command && REDIS_READ.test(command) ? null : hosts;
  }
  if (program.startsWith("mongo")) {
    const scripts = valuesOf(rest, /^eval$/, "-eval");
    return scripts.length > 0 && !scripts.some((one) => MONGO_CHANGE.test(one))
      ? null
      : hosts;
  }
  const letter = /^(psql|cqlsh)$/.test(program)
    ? "c"
    : program === "sqlcmd"
      ? "Q"
      : "e";
  const questions = valuesOf(rest, /^(execute|command|query)$/, letter)
    .flatMap((query) => query.split(";"))
    .filter((part) => part.trim());
  const reads =
    questions.length > 0 &&
    !rest.some((word) => /^(-f|--file)/.test(word)) &&
    questions.every(
      (part) =>
        SQL_READ.test(part) &&
        !SQL_CHANGE.test(part.replaceAll(/'[^']*'/g, "")),
    );
  return reads ? null : hosts;
}

const READS = /^(GET|HEAD|OPTIONS)$/i;
/** An address that starts with a port, such as “:3000/path”, is on this computer. */
const webHost = (address: string) => hostOf(address) || "localhost";

/** Options of curl that take a value. Short ones can stand together, as in “-sXDELETE”. */
const CURL_SHORT = "oHuAbcemwxKdFTXEyYzCrPQt";
const CURL_LONG =
  /^--(url|output|header|user|user-agent|cookie|cookie-jar|referer|max-time|write-out|proxy|config|data[\w-]*|json|form[\w-]*|upload-file|request|cert|key|cacert|connect-timeout|retry[\w-]*|resolve|range|output-dir)$/;

function curlChange(rest: string[]): string[] | null {
  let method: string | undefined;
  let sends = false;
  const addresses: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!;
    if (word.startsWith("--")) {
      const [name = "", ...given] = word.split("=");
      const value =
        CURL_LONG.test(name) && given.length === 0
          ? rest[++i]
          : given.join("=");
      if (name === "--request") method = value;
      if (name === "--url" && value) addresses.push(value);
      if (/^--(data|json|form|upload-file)/.test(name)) sends = true;
      if (name === "--get") method ??= "GET";
    } else if (word.startsWith("-")) {
      const letters = [...word.slice(1)];
      const taking = letters.findIndex((letter) => CURL_SHORT.includes(letter));
      const alone = taking < 0 ? letters : letters.slice(0, taking);
      if (alone.includes("G")) method ??= "GET";
      if (taking < 0) continue;
      const value = letters.slice(taking + 1).join("") || rest[++i];
      if (letters[taking] === "X") method = value;
      if ("dFT".includes(letters[taking]!)) sends = true;
    } else if (/^\d?>/.test(word)) {
      // The file that the output goes to.
      if (word.endsWith(">")) i++;
    } else addresses.push(word);
  }
  return (method ? READS.test(method) : !sends) ? null : addresses.map(webHost);
}

const wgetChange = (rest: string[]): string[] | null =>
  rest.some((word) => /^--(post|body|method=(?!GET))/i.test(word))
    ? rest.filter((word) => !word.startsWith("-")).map(webHost)
    : null;

function httpieChange(rest: string[]): string[] | null {
  const plain = rest.filter((word) => !word.startsWith("-"));
  const method = /^[A-Z]+$/.test(plain[0] ?? "") ? plain.shift() : undefined;
  const sends = plain.slice(1).some((word) => /^[\w.-]+:?=/.test(word));
  return (method ? READS.test(method) : !sends)
    ? null
    : plain.slice(0, 1).map(webHost);
}

const LIVE = /(^|[^a-z0-9])(prod|production)([^a-z0-9]|$)/i;
const TEAM =
  /(^|[^a-z0-9])(staging|stage|stg|uat|qa|preprod|sandbox|preview)([^a-z0-9]|$)/i;

/**
 * Looks at a shell command before the agent runs it. This stops the usual accidents.
 * It is not a wall: a program can do anything your account can, so the agent is also told the rules.
 */
export async function judgeCommand(
  command: string,
  allowed: ReadonlySet<string>,
): Promise<CommandVerdict> {
  for (const [pattern, reason] of REFUSED)
    if (pattern.test(command)) return { allow: false, reason };
  const programs = programsIn(command);
  const changes = programs
    .map(changeOf)
    .filter((change): change is string[] => change !== null);
  // Any other program does what it wants with a database that it is pointed at.
  const free = programs.filter(
    (program) =>
      program.run.length > 0 &&
      !LOOKS.test(nameOf(program.run[0]!)) &&
      !isDatabase(program),
  );
  // Settings such as DATABASE_URL=… and PGHOST=… hold for every program after them.
  const settings = programs.flatMap(({ words }) =>
    words.flatMap((word) => {
      const [, name = "", value = ""] =
        /^(?:-e)?([A-Za-z_]\w*)=(.+)$/s.exec(word) ?? [];
      return DATABASE_SETTING.test(name) ? [value] : [];
    }),
  );
  const hosts = new Set(
    [
      ...changes.flat(),
      ...(changes.length > 0 || free.length > 0 ? settings.map(hostOf) : []),
      ...free
        .flatMap(({ words }) =>
          words.flatMap((word) => word.match(DATABASE_ADDRESS) ?? []),
        )
        .map(hostOf),
    ].filter(Boolean),
  );
  // “source .env.production” and its relatives point everything after them somewhere else.
  const elsewhere = programs.some(
    ({ words }) =>
      words.some((word) =>
        /^(source|\.|dotenv|dotenvx|env-cmd|--env-file(=.*)?)$/.test(word),
      ) &&
      words.some(
        (word) =>
          /\.env[\w.-]*$/.test(word) && (LIVE.test(word) || TEAM.test(word)),
      ),
  );
  if (changes.length === 0 && hosts.size === 0 && !elsewhere)
    return { allow: true };

  let ask: string | null = null;
  for (const host of hosts) {
    if (host.includes("$"))
      return {
        allow: false,
        reason: `Write the address out in place of ${host}, so it is clear where this goes.`,
      };
    if (allowed.has(host)) continue;
    const reach = await reachOf(host);
    if (reach === "local") continue;
    // A bare name that this computer does not know is one inside a container, such as “db”.
    if (reach === "nowhere" && !host.includes(".")) continue;
    if (LIVE.test(host) || !SHARED.test(host))
      return {
        allow: false,
        reason: `${host} is not on this computer and looks like production. Chat Studio never writes there. Work on local data.`,
      };
    ask ??= host;
  }
  if (ask) return { ask };
  // When the address is known, a word such as “production” is only a name.
  if (hosts.size > 0 && !elsewhere) return { allow: true };
  const names = programs.flatMap(({ words }) =>
    words.filter((word) => !/\s/.test(word)),
  );
  if (names.some((word) => LIVE.test(word)))
    return {
      allow: false,
      reason:
        "This looks like a write to production. Chat Studio never does that. Work on local data.",
    };
  // An environment has no host to allow, so a host that you allowed in this chat stands for it.
  if (names.some((word) => TEAM.test(word)) && allowed.size === 0)
    return { ask: "a shared environment" };
  return { allow: true };
}
