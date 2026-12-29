import { existsSync, realpathSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import {
  nameOf,
  type PathEntry,
  type Place,
  type Project,
  type Worktree,
} from "@chat-studio/contracts";

import { find } from "./os/resolver";
import { Refusal } from "./refusal";

export const expand = (path: string) =>
  resolve(
    path === "~" || path.startsWith("~/")
      ? join(homedir(), path.slice(1))
      : path,
  );
export const shorten = (path: string) =>
  path === homedir() || path.startsWith(homedir() + sep)
    ? `~${path.slice(homedir().length)}`
    : path;

const inside = (folder: string, path: string) =>
  path === folder || path.startsWith(folder + sep);

const git = async (cwd: string, ...args: string[]) => {
  const program = find("git");
  if (!program) return null;
  const child = Bun.spawn([program, "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "ignore",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  const [out, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  return code === 0 ? out : null;
};

/** Reads `git worktree list --porcelain -z`. The first entry is always the main checkout. */
export function parseWorktrees(
  text: string,
  exists: (path: string) => boolean,
): Worktree[] {
  return text
    .split("\0\0")
    .filter((block) => block.trim())
    .flatMap((block, index): Worktree[] => {
      const fields = new Map(
        block
          .split("\0")
          .filter(Boolean)
          .map((line) => {
            const at = line.indexOf(" ");
            return at < 0
              ? [line, ""]
              : [line.slice(0, at), line.slice(at + 1)];
          }),
      );
      const path = fields.get("worktree");
      if (!path || fields.has("bare")) return [];
      return [
        {
          path,
          branch: fields.get("branch")?.replace(/^refs\/heads\//, "") ?? null,
          main: index === 0,
          commit: (fields.get("HEAD") ?? "").slice(0, 7),
          missing: fields.has("prunable") || !exists(path),
          locked: fields.has("locked"),
        },
      ];
    });
}

const nearestFolder = (path: string) => {
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return statSync(at).isDirectory() ? at : dirname(at);
};

/** The project around a path, with every worktree of its repository. Null when the path does not exist. */
export async function findProject(
  path: string,
): Promise<(Project & { here: string }) | null> {
  const full = expand(path);
  if (!existsSync(full)) return null;
  const folder = realpathSync(nearestFolder(full));
  const [top, list] = await Promise.all([
    git(folder, "rev-parse", "--show-toplevel"),
    git(folder, "worktree", "list", "--porcelain", "-z"),
  ]);
  if (!top || !list)
    return {
      path: folder,
      name: basename(folder),
      worktrees: [],
      here: folder,
    };
  const worktrees = parseWorktrees(list, existsSync);
  const main = worktrees.find((each) => each.main)?.path ?? top.trim();
  return { path: main, name: basename(main), worktrees, here: top.trim() };
}

/** The place a chat works in: the worktree the path is inside, which is the main checkout for most paths. */
export async function placeOf(path: string): Promise<Place | null> {
  const project = await findProject(path);
  if (!project) return null;
  const at = project.worktrees.find((each) => each.path === project.here);
  return {
    project: shorten(project.path),
    name: project.name,
    worktree: shorten(project.here),
    branch: at?.branch ?? null,
    main: !at || at.main,
  };
}

/** The place a message is about: the first of its paths that exists. */
export async function placeIn(paths: readonly string[]): Promise<Place | null> {
  for (const path of paths) {
    const place = await placeOf(path);
    if (place) return place;
  }
  return null;
}

/** Looks again at a chat's worktree before the agent uses it, and says plainly what is wrong with it. */
export async function checkPlace(
  place: Place,
): Promise<{ place: Place; problem: string | null }> {
  const folder = expand(place.worktree);
  if (existsSync(folder)) {
    const now = await placeOf(folder);
    if (now && now.worktree === shorten(realpathSync(folder)))
      return { place: now, problem: null };
  }
  // It may have moved: git still lists it by its branch.
  const project = existsSync(expand(place.project))
    ? await findProject(place.project)
    : null;
  const moved =
    place.branch &&
    project?.worktrees.find(
      (each) => each.branch === place.branch && !each.missing,
    );
  const name = `${nameOf(place.worktree)}${place.branch ? ` (${place.branch})` : ""}`;
  if (moved)
    return {
      place,
      problem: `The worktree ${name} is no longer at ${place.worktree}. Its branch is now checked out at ${shorten(moved.path)}. Choose that worktree to carry on.`,
    };
  return {
    place,
    problem: project
      ? `The worktree ${name} is gone from ${place.worktree}. Choose another worktree of ${place.name} to carry on.`
      : `The folder ${place.project} is gone. Mention the folder where the project is now.`,
  };
}

const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "target",
  "Library",
  ".Trash",
  ".cache",
  ".next",
  ".venv",
  "__pycache__",
]);

/** Files and folders for an @path. Follows a typed path folder by folder, and otherwise searches the projects you use. */
export async function findPaths(
  query: string,
  known: readonly string[],
): Promise<PathEntry[]> {
  const typed = /^(~|\/|\.{1,2}\/)/.test(query);
  if (typed) {
    const full = query.endsWith("/") ? expand(query) : dirname(expand(query));
    const start =
      query === "~"
        ? ""
        : query.endsWith("/")
          ? ""
          : basename(query).toLowerCase();
    const entries = await list(query === "~" ? homedir() : full);
    return rank(entries, start).slice(0, 30);
  }
  const words = query.toLowerCase();
  const roots = known.map(expand).filter(existsSync);
  const found: PathEntry[] = roots
    .map((path) => ({ path: shorten(path), folder: true }))
    .filter(({ path }) => path.toLowerCase().includes(words));
  if (words.length < 2) return found.slice(0, 30);
  const deadline = Date.now() + 120;
  for (const root of roots) {
    const files = (await git(root, "ls-files", "-z"))?.split("\0") ?? [];
    for (const file of files)
      if (file.toLowerCase().includes(words))
        found.push({ path: shorten(join(root, file)), folder: false });
    if (Date.now() > deadline || found.length > 300) break;
  }
  const score = ({ path }: PathEntry) =>
    (basename(path).toLowerCase().startsWith(words) ? 0 : 1) * 1000 +
    path.length;
  return found.sort((a, b) => score(a) - score(b)).slice(0, 30);
}

async function list(folder: string): Promise<PathEntry[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries
      .filter((entry) => !SKIP.has(entry.name))
      .map((entry) => ({
        path: shorten(join(folder, entry.name)),
        folder: entry.isDirectory(),
      }));
  } catch {
    return [];
  }
}

const rank = (entries: PathEntry[], start: string) =>
  entries
    .filter(
      ({ path }) =>
        basename(path).toLowerCase().includes(start) &&
        (start.startsWith(".") || !basename(path).startsWith(".")),
    )
    .sort(
      (a, b) =>
        Number(!basename(a.path).toLowerCase().startsWith(start)) -
          Number(!basename(b.path).toLowerCase().startsWith(start)) ||
        Number(b.folder) - Number(a.folder) ||
        a.path.localeCompare(b.path),
    );

/** A path that must stay within a folder, whatever the name contains. */
export function within(folder: string, name: string): string {
  const full = resolve(folder, name);
  if (!inside(resolve(folder), full) || relative(folder, full) === "")
    throw new Refusal("That file is outside the chat's folder.", "invalid");
  return full;
}
