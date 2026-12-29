import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Take } from "@chat-studio/contracts";
import { Schema } from "effect";

/** When a picture was taken in milliseconds from the start, where it is in the file, and the page size it shows. */
export type FrameEntry = [
  at: number,
  offset: number,
  length: number,
  width: number,
  height: number,
];

/** Writes the pictures of one window, one after the other, with a list of where each one is. */
export class FootageWriter {
  readonly #file: WriteStream;
  readonly #index: FrameEntry[] = [];
  #offset = 0;

  constructor(
    readonly folder: string,
    readonly window: string,
  ) {
    this.#file = createWriteStream(join(folder, `${window}.mjpeg`), {
      mode: 0o600,
    });
  }

  add(at: number, picture: Buffer, width: number, height: number) {
    this.#index.push([
      Math.round(at * 10) / 10,
      this.#offset,
      picture.length,
      width,
      height,
    ]);
    this.#offset += picture.length;
    this.#file.write(picture);
  }

  get frames(): readonly FrameEntry[] {
    return this.#index;
  }

  async close() {
    await new Promise<void>((resolve, reject) => {
      this.#file.once("error", reject);
      this.#file.end(() => resolve());
    });
    await writeFile(
      join(this.folder, `${this.window}.json`),
      JSON.stringify(this.#index),
      { mode: 0o600 },
    );
  }
}

/** Moments when the page was moving and a picture came late. A page that stands still sends none, which is fine. */
export function countDropped(
  frames: readonly FrameEntry[],
  step: number,
): number {
  let dropped = 0;
  for (let i = 2; i < frames.length - 1; i++) {
    const [before, gap, after] = [
      frames[i - 1]![0] - frames[i - 2]![0],
      frames[i]![0] - frames[i - 1]![0],
      frames[i + 1]![0] - frames[i]![0],
    ];
    if (
      before < step * 1.5 &&
      after < step * 1.5 &&
      gap > step * 1.6 &&
      gap < step * 8
    )
      dropped += Math.round(gap / step) - 1;
  }
  return dropped;
}

/** A take counts only once this file is there, so half a take from a crash is never used. */
export async function saveTake(folder: string, take: Take) {
  const file = join(folder, "take.json");
  await writeFile(`${file}.new`, JSON.stringify(take, null, 1), {
    mode: 0o600,
  });
  await rename(`${file}.new`, file);
}

const readTakeFile = Schema.decodeUnknownSync(Take);
export const readTake = async (folder: string): Promise<Take> =>
  readTakeFile(JSON.parse(await readFile(join(folder, "take.json"), "utf8")));
export const readFrames = async (
  folder: string,
  window: string,
): Promise<FrameEntry[]> =>
  JSON.parse(
    await readFile(join(folder, `${window}.json`), "utf8"),
  ) as FrameEntry[];
export const newFolder = (folder: string) =>
  mkdir(folder, { recursive: true, mode: 0o700 });
