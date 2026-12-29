import { mkdir, readdir, readlink, symlink, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { homeFolder } from "../../instance/instance";

const namesIn = (folder: string) => readdir(folder).catch(() => []);

/**
 * Codex runs what a saved rule allows without asking us, and it has no setting to leave the rules out.
 * So when a person has some, our chats get a home with links to all of theirs except the rules.
 */
export async function withoutRules(
  env: Record<string, string | undefined>,
): Promise<Record<string, string | undefined>> {
  const theirs = env.CODEX_HOME ?? join(homedir(), ".codex");
  if ((await namesIn(join(theirs, "rules"))).length === 0) return env;
  const ours = join(homeFolder(), "codex");
  await mkdir(ours, { recursive: true, mode: 0o700 });
  // Codex would make this one in our home, and then a conversation is lost without it.
  await mkdir(join(theirs, "sessions"), { recursive: true });
  // Its databases are opened in place, because their side files must stay next to them.
  const wanted = (await namesIn(theirs)).filter(
    (name) => name !== "rules" && !/\.sqlite(-\w+)?$/.test(name),
  );
  for (const name of new Set([...wanted, ...(await namesIn(ours))])) {
    const link = join(ours, name);
    const now = await readlink(link).catch(() => null);
    const right = wanted.includes(name) ? join(theirs, name) : null;
    if (now === right) continue;
    if (now) await unlink(link).catch(() => {});
    // Two chats can start at once, and Codex may have made a file of its own here.
    if (right) await symlink(right, link).catch(() => {});
  }
  return { CODEX_SQLITE_HOME: theirs, ...env, CODEX_HOME: ours };
}
