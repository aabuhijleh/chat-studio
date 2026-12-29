import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { cp, mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

import type { ChatState, Storage as StorageView } from "@chat-studio/contracts";

import type { Log } from "./log";
import { messageOf, Refusal } from "./refusal";
import type { Store } from "./store";

const MARKER = ".chat-studio-storage";
const CHAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Saved before a move starts. It says how far the move got, whatever happened to us. */
interface Move {
  from: string;
  to: string;
  bring: boolean;
}

export async function sizeOf(path: string): Promise<number> {
  try {
    const info = await stat(path);
    if (!info.isDirectory()) return info.size;
    const names = await readdir(path, { recursive: true, withFileTypes: true });
    const sizes = await Promise.all(
      names
        .filter((entry) => entry.isFile())
        .map((entry) =>
          stat(join(entry.parentPath, entry.name)).then(
            ({ size }) => size,
            () => 0,
          ),
        ),
    );
    return sizes.reduce((sum, size) => sum + size, 0);
  } catch {
    return 0;
  }
}

/** The folders in a folder. Finder leaves files of its own wherever a person looks. */
export const foldersIn = async (folder: string) =>
  (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);

/** Whether two paths lead to one folder. Letter case, links and mounts can all give a folder a second name. */
const same = (one: string, other: string): boolean => {
  try {
    const [a, b] = [statSync(one), statSync(other)];
    return a.dev === b.dev && a.ino === b.ino;
  } catch {
    return false;
  }
};
/** Whether a folder is another one, or somewhere inside it. */
const inside = (folder: string, outer: string): boolean => {
  if (!existsSync(folder)) return false;
  for (let at = realpathSync.native(folder); ; at = dirname(at)) {
    if (same(at, outer)) return true;
    if (dirname(at) === at) return false;
  }
};

/** Where each chat's videos, footage and uploads are. The only code that moves or deletes whole folders. */
export class Storage {
  #folder: string;
  #move: StorageView["move"] = null;

  constructor(
    readonly store: Store,
    readonly usual: string,
    readonly log: Log,
  ) {
    this.#folder = (store.value("storage") as string | undefined) ?? usual;
  }

  get folder() {
    return this.#folder;
  }
  get moving() {
    return this.#move?.state === "moving";
  }

  prepare() {
    try {
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
      const marker = join(this.#folder, MARKER);
      if (!existsSync(marker))
        writeFileSync(marker, "Chat Studio keeps videos and footage here.\n");
    } catch (error) {
      throw new Refusal(
        `The folder for videos, ${this.#folder}, cannot be used: ${messageOf(error)}. Connect the disk, or choose another folder.`,
        "missing",
      );
    }
  }

  chatFolder(chat: string): string {
    if (!CHAT.test(chat)) throw new Refusal("That is not a chat.", "invalid");
    return join(this.#folder, chat);
  }

  /** The chat's folder, made if it is not there. Refuses while files are on their way to another disk. */
  async use(chat: string): Promise<string> {
    if (this.moving)
      throw new Refusal(
        "Your videos are being moved to another folder. Try again when that is done.",
      );
    this.prepare();
    const folder = this.chatFolder(chat);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    return folder;
  }

  /** Deletes one chat's folder and nothing else. Running it again after a crash finishes the job. */
  async remove(chat: string) {
    const folder = this.chatFolder(chat);
    if (!existsSync(folder)) return;
    // A link here would lead to files that are not ours. Remove the link, never what it points to.
    if (lstatSync(folder).isSymbolicLink()) return rm(folder);
    if (realpathSync(folder) !== join(realpathSync(this.#folder), chat))
      throw new Refusal(
        "The chat's folder is not where it should be, so nothing was deleted.",
      );
    await rm(folder, { recursive: true, force: true, maxRetries: 3 });
  }

  /** What deleting a chat would remove. */
  async sizeOfChat({ id, videos, run }: ChatState) {
    const folder = this.chatFolder(id);
    const [videoBytes, footageBytes, bytes] = await Promise.all([
      sizeOf(join(folder, "videos")),
      sizeOf(join(folder, "footage")),
      sizeOf(folder),
    ]);
    return {
      videos: new Set(videos.map((video) => video.id)).size,
      versions: videos.length,
      videoBytes,
      footageBytes,
      bytes,
      working: run !== null,
    };
  }

  async view(): Promise<StorageView> {
    const chats = existsSync(this.#folder)
      ? (await readdir(this.#folder)).filter((name) => CHAT.test(name))
      : [];
    let [count, videos, footage, all] = [0, 0, 0, 0];
    await Promise.all(
      chats.map(async (chat) => {
        const folder = join(this.#folder, chat);
        const made = join(folder, "videos");
        const finished = existsSync(made)
          ? (
              await Promise.all(
                (await foldersIn(made)).map(async (id) =>
                  (await readdir(join(made, id))).some((name) =>
                    /^v\d+$/.test(name),
                  ),
                ),
              )
            ).filter(Boolean).length
          : 0;
        const [v, f, a] = await Promise.all([
          sizeOf(made),
          sizeOf(join(folder, "footage")),
          sizeOf(folder),
        ]);
        count += finished;
        videos += v;
        footage += f;
        all += a;
      }),
    );
    let free = 0;
    try {
      const disk = await statfs(
        existsSync(this.#folder) ? this.#folder : resolve(this.#folder, ".."),
      );
      free = disk.bavail * disk.bsize;
    } catch {
      // A disk that is not connected has no free space to show.
    }
    return {
      folder: this.#folder,
      isDefault: this.#folder === this.usual,
      videos: { count, bytes: videos },
      footage,
      other: all - videos - footage,
      free,
      move: this.#move,
    };
  }

  /** Checks a new folder before anything is moved into it. */
  async check(to: string): Promise<string> {
    const target = resolve(to);
    const probe = join(target, `.chat-studio-${crypto.randomUUID()}`);
    try {
      await mkdir(target, { recursive: true });
      writeFileSync(probe, "");
      await rm(probe);
    } catch {
      throw new Refusal(
        `Chat Studio cannot write to ${target}. Choose another folder.`,
        "refused",
      );
    }
    // Only now, because a folder that is not there yet cannot be compared.
    if (same(target, this.#folder))
      throw new Refusal("Your videos are already in that folder.", "invalid");
    if (inside(target, this.#folder) || inside(this.#folder, target))
      throw new Refusal(
        "Choose a folder that is not inside the current one, and does not contain it.",
        "invalid",
      );
    return target;
  }

  /**
   * Copies everything, checks the copy, switches over, and only then deletes the old files.
   * Until the switch the old folder is the real one. After it, the new one is. A crash at any point leaves one complete set.
   */
  async change(to: string, bring: boolean, changed: () => void): Promise<void> {
    if (this.moving) throw new Refusal("A move is already going on.");
    const target = await this.check(to);
    const from = this.#folder;
    if (bring) {
      const [need, disk] = await Promise.all([sizeOf(from), statfs(target)]);
      // On one disk, a copy usually shares its space with the first file.
      const sameDisk =
        (await stat(from).catch(() => null))?.dev === (await stat(target)).dev;
      if (!sameDisk && disk.bavail * disk.bsize < need * 1.05)
        throw new Refusal(
          "There is not enough free space in that folder for your videos.",
        );
    }
    await this.#run({ from, to: target, bring }, changed);
  }

  /** Finishes or undoes a move that a crash cut short. */
  async recover(changed: () => void) {
    const move = this.store.value("storage-move") as Move | null | undefined;
    if (!move) return;
    this.log.warn("Going on with a move that was cut short", { ...move });
    if (this.#folder === move.to) {
      // Still a move: another one must not start while old files are being deleted.
      this.#move = {
        to: move.to,
        done: 0,
        total: 0,
        state: "moving",
        problem: null,
      };
      changed();
      await this.#clear(move).catch((error: unknown) =>
        this.log.warn("Old copies are still there", {
          error: messageOf(error),
        }),
      );
      this.#move = { ...this.#move, state: "finished" };
      changed();
    } else
      await this.#run(move, changed).catch((error: unknown) =>
        this.log.error("The move did not finish", { error: messageOf(error) }),
      );
  }

  async #run(move: Move, changed: () => void) {
    const { from, to, bring } = move;
    // First of all, so nothing new is written while the files are on their way.
    this.#move = { to, done: 0, total: 0, state: "moving", problem: null };
    this.store.setValue("storage-move", move);
    const undo: (() => Promise<void>)[] = [];
    let names: string[];
    try {
      names =
        bring && existsSync(from)
          ? (await readdir(from)).filter((name) => CHAT.test(name))
          : [];
      this.#move = { ...this.#move, total: names.length };
      changed();
      for (const name of names) {
        undo.push(await copyWhole(join(from, name), join(to, name)));
        this.#move = { ...this.#move, done: this.#move.done + 1 };
        changed();
      }
    } catch (error) {
      // The old folder was never touched. Put the new one back as it was.
      for (const back of undo)
        await back().catch((failed: unknown) =>
          this.log.warn("A copy could not be taken back", {
            error: messageOf(failed),
          }),
        );
      this.store.setValue("storage-move", null);
      const problem = `The move did not finish: ${why(error)}. Your videos are still in ${from}.`;
      this.#move = { ...this.#move, state: "failed", problem };
      changed();
      throw new Refusal(problem, "failed");
    }
    // From here on the new folder is the real one. Nothing below may ever undo a copy.
    this.store.setValue("storage", to === this.usual ? null : to);
    this.#folder = to;
    this.prepare();
    try {
      await this.#clear(move);
      this.#move = { ...this.#move, state: "finished" };
      this.log.info("Storage changed", { from, to, chats: names.length });
    } catch (error) {
      // The note about the move stays, so the next start clears the rest.
      this.#move = {
        ...this.#move,
        state: "finished",
        problem: `Your videos are in ${to}. Some old copies are still in ${from}. Chat Studio deletes them when it starts again.`,
      };
      this.log.warn("Old copies are left over from a move", {
        from,
        error: messageOf(error),
      });
    } finally {
      changed();
    }
  }

  async #clear({ from, to, bring }: Move) {
    if (bring && existsSync(to))
      for (const name of await readdir(to))
        if (name.endsWith(ASIDE))
          await rm(join(to, name), { recursive: true, force: true });
    // Two names for one folder must never look like an old and a new one.
    if (bring && existsSync(from) && !same(from, to))
      for (const name of (await readdir(from)).filter((each) =>
        CHAT.test(each),
      ))
        // Delete an old copy only when its new one is there.
        if (existsSync(join(to, name)))
          await rm(join(from, name), { recursive: true, force: true });
    if (bring && !same(from, to)) await rm(join(from, MARKER), { force: true });
    this.store.setValue("storage-move", null);
  }
}

/** A system error in plain words. Its own text is two long paths. */
const why = (error: unknown) =>
  ({
    ENOSPC: "the disk is full",
    EDQUOT: "the disk is full",
    EACCES: "a file may not be read or written",
    EPERM: "a file may not be read or written",
    EROFS: "that disk cannot be written to",
    ENOENT: "a file or the disk is gone",
    EIO: "the disk gave an error",
  })[(error as { code?: string }).code ?? ""] ?? messageOf(error);

const ASIDE = ".before";

const filesIn = async (folder: string) =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)));

/** Whether every file of one folder is in the other, with the same size and age. */
async function holds(folder: string, other: string): Promise<boolean> {
  for (const file of await filesIn(other)) {
    const [there, here] = await Promise.all([
      stat(join(folder, file)).catch(() => null),
      stat(join(other, file)),
    ]);
    // Some disks keep time in steps of two seconds.
    if (
      there?.size !== here.size ||
      Math.abs(there.mtimeMs - here.mtimeMs) > 2000
    )
      return false;
  }
  return true;
}

/**
 * Copies a folder next to its target, checks every file, and puts it in place in one step.
 * The target can already have files of this chat, from a time when it was in use. Those are kept too.
 * Returns what puts the target back as it was.
 */
async function copyWhole(
  from: string,
  to: string,
): Promise<() => Promise<void>> {
  const unfinished = `${to}.copying`;
  const aside = `${to}${ASIDE}`;
  // What has a second name is the original, and the target is a copy that a crash or a failed undo left.
  const restore = async () => {
    await rm(to, { recursive: true, force: true });
    if (existsSync(aside)) await rename(aside, to);
  };
  if (existsSync(aside)) await restore();
  // Nobody knows whose files these are, so an undo leaves them.
  if (existsSync(to) && (await holds(to, from))) return async () => {};
  try {
    await rm(unfinished, { recursive: true, force: true });
    const copy = (source: string) =>
      cp(source, unfinished, {
        recursive: true,
        preserveTimestamps: true,
        force: true,
      });
    if (existsSync(to)) await copy(to);
    await copy(from);
    if (!(await holds(unfinished, from)))
      throw new Error("A copied file does not match");
    if (existsSync(to)) await rename(to, aside);
    await rename(unfinished, to);
  } catch (error) {
    await rm(unfinished, { recursive: true, force: true }).catch(() => {});
    if (existsSync(aside)) await restore();
    throw error;
  }
  return restore;
}
