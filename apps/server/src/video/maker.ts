import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  type Chapter,
  type DrawnEdit,
  type Edit,
  type RecordedEdit,
  type Take,
  type Video,
} from "@chat-studio/contracts";
import { SAMPLE_RATE, Timeline } from "@chat-studio/film";
import type { FrameIndex } from "@chat-studio/film/page-input";

import { readFrames, readTake } from "../browser/footage";
import type { Processes } from "../instance/processes";
import type { Log } from "../log";
import { need } from "../os/resolver";
import { Refusal } from "../refusal";
import { foldersIn } from "../storage";
import type { Drawer, Renderer } from "./renderer";
import { mixTrack, type Speech, toWav } from "./sound";

/** Change this when the drawing itself changes, so old parts are drawn again. */
const DRAWING = 4;

export interface MakeOptions {
  chat: string;
  /** The chat's own folder. */
  folder: string;
  id: string;
  version: number;
  edit: Edit;
  change?: string;
  /** Turns words into sound. Null when the video has no voice. */
  speak: ((text: string) => Promise<Float32Array>) | null;
  signal: AbortSignal;
  progress(label: string, share: number): void;
}

export interface Made {
  video: Video;
  file: string;
  /** Shots that were drawn now. The others were used again as they are. */
  drawn: string[];
  problems: string[];
}

const COLOR = [
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "iec61966-2-1",
  "-color_range",
  "tv",
];

/** Turns an edit into a finished video file. The same edit and footage always give the same video. */
export class Maker {
  constructor(
    readonly renderer: Renderer,
    readonly processes: Processes,
    readonly log: Log,
  ) {}

  async #ffmpeg(
    chat: string,
    args: string[],
    signal: AbortSignal,
    feed?: (write: (data: Uint8Array) => Promise<void>) => Promise<void>,
    /** How long it may take without a feed. Null for work that grows with the footage. */
    limit: number | null = 120_000,
  ) {
    signal.throwIfAborted();
    const child = this.processes.start(
      [
        need("ffmpeg"),
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        ...args,
      ],
      {
        role: "encoder",
        name: "ffmpeg",
        chat,
        stdin: "pipe",
        stdout: "ignore",
      },
    );
    const said = new Response(child.stderr).text();
    const stop = () => child.kill("SIGKILL");
    signal.addEventListener("abort", stop, { once: true });
    // Work without a feed is short. If it is not over by now, it never will be.
    const deadline = feed || limit === null ? null : setTimeout(stop, limit);
    try {
      let broken: unknown;
      try {
        await feed?.(async (data) => {
          if (child.exitCode !== null) throw new Error("The encoder stopped.");
          void child.stdin.write(data);
          await child.stdin.flush();
        });
        await child.stdin.end();
      } catch (error) {
        broken = error;
        child.kill("SIGKILL");
      }
      const code = await child.exited;
      signal.throwIfAborted();
      if (code !== 0 || broken)
        throw new Refusal(
          `The video could not be written. ${(await said).trim().split("\n").at(-1) || "The encoder stopped."}`,
          "failed",
        );
    } finally {
      if (deadline) clearTimeout(deadline);
      signal.removeEventListener("abort", stop);
    }
  }

  async #encode(
    options: MakeOptions,
    drawer: Drawer,
    target: string,
    frames: number,
    timeOf: (frame: number) => number,
    drawnFrame: () => void,
  ) {
    const { edit, signal, chat } = options;
    const unfinished = `${target}.${crypto.randomUUID().slice(0, 8)}.part.mp4`;
    try {
      await this.#ffmpeg(
        chat,
        [
          "-f",
          "image2pipe",
          "-framerate",
          String(edit.fps),
          "-c:v",
          "mjpeg",
          "-color_range",
          "pc",
          "-i",
          "pipe:0",
          "-vf",
          "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "17",
          "-g",
          String(edit.fps * 2),
          // Pictures stay in order, so parts can be joined at exact times.
          "-bf",
          "0",
          ...COLOR,
          "-video_track_timescale",
          "90000",
          "-an",
          unfinished,
        ],
        signal,
        (write) =>
          drawer.frames(edit, frames, timeOf, async (picture) => {
            await write(picture);
            drawnFrame();
          }),
      );
      await rename(unfinished, target);
    } finally {
      await rm(unfinished, { force: true });
    }
  }

  /** Making and packing use the same footage files, so for one chat they take turns. */
  readonly #turns = new Map<string, Promise<unknown>>();
  #inTurn<T>(chat: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.#turns.get(chat) ?? Promise.resolve()).then(work);
    const settled = mine.catch(() => {});
    this.#turns.set(chat, settled);
    void settled.then(() => {
      if (this.#turns.get(chat) === settled) this.#turns.delete(chat);
    });
    return mine;
  }

  make(options: MakeOptions): Promise<Made> {
    return this.#inTurn(options.chat, () => this.#make(options));
  }

  /**
   * Turns raw pictures into a small video file of the same quality, once a chat is quiet.
   * One minute of a busy app shrinks from about a gigabyte to 40 megabytes.
   */
  pack(chat: string, folder: string, signal: AbortSignal): Promise<void> {
    return this.#inTurn(chat, async () => {
      const footage = join(folder, "footage");
      if (!existsSync(footage)) return;
      for (const id of await foldersIn(footage)) {
        const at = join(footage, id);
        if (!existsSync(join(at, "take.json"))) continue;
        for (const { id: window } of (await readTake(at)).windows) {
          const [raw, packed] = [
            join(at, `${window}.mjpeg`),
            join(at, `${window}.mp4`),
          ];
          if (!existsSync(raw)) continue;
          if (!existsSync(packed)) {
            const index = await readFrames(at, window);
            // A window that changed its size has pictures of different sizes, which one video cannot hold.
            if (
              index.length === 0 ||
              new Set(
                index.map(([, , , width, height]) => `${width} ${height}`),
              ).size > 1
            )
              continue;
            const unfinished = `${packed}.part.mp4`;
            await this.#ffmpeg(
              chat,
              [
                "-f",
                "mjpeg",
                "-framerate",
                "60",
                "-i",
                raw,
                "-fps_mode",
                "passthrough",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "12",
                "-pix_fmt",
                "yuvj420p",
                "-g",
                "30",
                unfinished,
              ],
              signal,
              undefined,
              null,
            );
            const count = await this.#count(chat, unfinished);
            if (count !== index.length) {
              await rm(unfinished, { force: true });
              this.log.warn(
                "Footage was not packed: the count of pictures differs",
                { take: id, window, count, expected: index.length },
              );
              continue;
            }
            await rename(unfinished, packed);
          }
          await rm(raw);
        }
      }
    });
  }

  async #count(chat: string, file: string): Promise<number> {
    const child = this.processes.start(
      [
        need("ffprobe"),
        "-v",
        "error",
        "-count_packets",
        "-select_streams",
        "v",
        "-show_entries",
        "stream=nb_read_packets",
        "-of",
        "csv=p=0",
        file,
      ],
      {
        role: "encoder",
        name: "ffprobe",
        chat,
        stdin: "ignore",
        stdout: "pipe",
      },
    );
    return Number.parseInt(await new Response(child.stdout).text(), 10);
  }

  /** Brings the raw pictures back, with a new list of where each one is. The times stay as they were. */
  async #unpack(
    chat: string,
    folder: string,
    window: string,
    signal: AbortSignal,
  ) {
    const raw = join(folder, `${window}.mjpeg`);
    const packed = join(folder, `${window}.mp4`);
    if (existsSync(raw) || !existsSync(packed)) return;
    await this.#ffmpeg(
      chat,
      [
        "-i",
        packed,
        "-fps_mode",
        "passthrough",
        "-c:v",
        "mjpeg",
        "-q:v",
        "2",
        "-f",
        "mjpeg",
        `${raw}.part`,
      ],
      signal,
      undefined,
      null,
    );
    const { size } = await stat(`${raw}.part`);
    const starts = await pictureStarts(Bun.file(`${raw}.part`));
    const index = await readFrames(folder, window);
    if (starts.length !== index.length)
      throw new Refusal(
        "The footage of this video is damaged. Record it again.",
        "failed",
      );
    const next = index.map(([at, , , width, height], i) => [
      at,
      starts[i],
      (starts[i + 1] ?? size) - starts[i]!,
      width,
      height,
    ]);
    await writeFile(join(folder, `${window}.json.part`), JSON.stringify(next));
    // The pictures come last: as long as they are missing, this starts again.
    await rename(
      join(folder, `${window}.json.part`),
      join(folder, `${window}.json`),
    );
    await rename(`${raw}.part`, raw);
  }

  async #make(options: MakeOptions): Promise<Made> {
    // The id becomes a folder and an address.
    if (!/^[a-z0-9-]{1,60}$/.test(options.id))
      throw new Refusal("That is not the id of a video.", "invalid");
    const base = join(options.folder, "videos", options.id);
    const work = join(
      base,
      `.new-${options.version}-${crypto.randomUUID().slice(0, 8)}`,
    );
    await mkdir(work, { recursive: true, mode: 0o700 });
    const began = performance.now();
    try {
      const made =
        options.edit.kind === "recorded"
          ? await this.#recorded(
              options as MakeOptions & { edit: RecordedEdit },
              base,
              work,
            )
          : await this.#drawn(
              options as MakeOptions & { edit: DrawnEdit },
              work,
            );
      const file = join(work, "video.mp4");
      await this.#ffmpeg(
        options.chat,
        [
          "-ss",
          made.poster.toFixed(3),
          "-i",
          file,
          "-frames:v",
          "1",
          "-vf",
          "scale='min(1280,iw)':-2",
          "-q:v",
          "3",
          join(work, "poster.jpg"),
        ],
        options.signal,
      );
      await writeFile(
        join(work, "edit.json"),
        JSON.stringify(made.edit, null, 1),
      );
      const { size } = await stat(file);
      const { edit } = made;
      const video: Video = {
        id: options.id,
        version: options.version,
        title: edit.title,
        kind: edit.kind,
        seconds: Math.round(made.seconds * 100) / 100,
        width: edit.width,
        height: edit.height,
        chapters: made.chapters,
        bytes: size,
        ...(options.change && { change: options.change }),
        ...(made.narrated && { narrated: true }),
      };
      await writeFile(join(work, "video.json"), JSON.stringify(video, null, 1));
      const final = join(base, `v${options.version}`);
      // The last step is one rename, so a version is there completely or not at all.
      await rm(final, { recursive: true, force: true });
      await rename(work, final);
      this.log.info("Video made", {
        video: options.id,
        version: options.version,
        seconds: video.seconds,
        drawn: made.drawn,
        tookMs: Math.round(performance.now() - began),
        bytes: size,
      });
      return {
        video,
        file: join(final, "video.mp4"),
        drawn: made.drawn,
        problems: made.problems,
      };
    } catch (error) {
      await rm(work, { recursive: true, force: true });
      throw error;
    }
  }

  async #recorded(
    options: MakeOptions & { edit: RecordedEdit },
    base: string,
    work: string,
  ) {
    const footage = join(options.folder, "footage");
    const takes = new Map<string, Take>();
    const frames: Record<string, Record<string, FrameIndex>> = {};
    for (const id of new Set(options.edit.shots.map((shot) => shot.take))) {
      const folder = join(footage, id);
      if (!existsSync(join(folder, "take.json")))
        throw new Refusal(
          "The footage of this video is gone. Record it again.",
          "missing",
        );
      const take = await readTake(folder);
      for (const window of take.windows)
        await this.#unpack(options.chat, folder, window.id, options.signal);
      takes.set(id, take);
      frames[id] = Object.fromEntries(
        await Promise.all(
          take.windows.map(
            async (window) =>
              [window.id, await readFrames(folder, window.id)] as const,
          ),
        ),
      );
    }
    let { edit } = options;
    const speeches = new Map<string, Float32Array>();
    if (options.speak) {
      const spoken = edit.shots.filter((shot) => shot.narration.trim());
      for (const [index, shot] of spoken.entries()) {
        options.progress("Speaking the script", index / spoken.length);
        speeches.set(shot.id, await options.speak(shot.narration));
      }
      // A shot lasts at least as long as what is said over it.
      edit = {
        ...edit,
        shots: edit.shots.map((shot) => {
          const speech = speeches.get(shot.id);
          const length =
            shot.spans.reduce(
              (sum, span) => sum + (span.to - span.from) / span.rate,
              0,
            ) + shot.hold;
          const need = speech ? (speech.length / SAMPLE_RATE) * 1000 + 550 : 0;
          return need > length
            ? { ...shot, hold: shot.hold + need - length }
            : shot;
        }),
      };
    }
    const timeline = new Timeline(edit, takes);
    const parts = join(base, "parts");
    await mkdir(parts, { recursive: true, mode: 0o700 });
    const list = timeline.placements.map((placement) => {
      const { shot, take } = placement;
      const { sound: _s, soundOn: _o, volume: _v, ...look } = edit.look;
      const { narration: _n, title: _t, ...picture } = shot;
      const key = createHash("sha256")
        .update(
          JSON.stringify([
            DRAWING,
            picture,
            timeline.entering(placement),
            look,
            edit.captions,
            edit.width,
            edit.height,
            edit.fps,
            take.id,
          ]),
        )
        .digest("hex")
        .slice(0, 24);
      return { placement, file: join(parts, `${key}.mp4`) };
    });
    const missing = list.filter(({ file }) => !existsSync(file));
    const total = missing.reduce(
      (sum, { placement }) => sum + placement.frames,
      0,
    );
    const problems: string[] = [];
    if (missing.length > 0) {
      const job = {
        input: { edit, takes: [...takes.values()], frames },
        footage: (take: string, window: string) =>
          takes.get(take)?.windows.some(({ id }) => id === window)
            ? join(footage, take, `${window}.mjpeg`)
            : "",
      };
      await this.renderer.run(job, options.signal, async (drawer) => {
        let done = 0;
        for (const { placement, file } of missing) {
          const timeOf = (frame: number) =>
            (placement.start + (frame * 1000) / edit.fps) / 1000;
          await this.#encode(
            options,
            drawer,
            file,
            placement.frames,
            timeOf,
            () => {
              done++;
              if (done % 10 === 0)
                options.progress("Drawing the video", done / total);
            },
          );
        }
        problems.push(...drawer.problems);
      });
    }
    const listing = join(work, "parts.txt");
    await writeFile(
      listing,
      list
        .map(({ file }) => `file '${file.replaceAll("'", "'\\''")}'`)
        .join("\n"),
    );
    const seconds = timeline.length / 1000;
    const speech: Speech[] = timeline.placements.flatMap(({ shot, start }) => {
      const samples = speeches.get(shot.id);
      return samples ? [{ at: start / 1000 + 0.25, samples }] : [];
    });
    await this.#join(
      options,
      listing,
      work,
      toWav(
        mixTrack(
          seconds,
          timeline.clicks().map(({ at }) => at / 1000),
          edit.look,
          speech,
        ),
      ),
    );
    await rm(listing);
    const chapters = timeline.placements.reduce<Chapter[]>(
      (found, { shot, start }) =>
        shot.title && found.at(-1)?.label !== shot.title
          ? [...found, { at: Math.round(start / 10) / 100, label: shot.title }]
          : found,
      [],
    );
    const middle =
      timeline.placements[Math.floor(timeline.placements.length / 2)]!;
    return {
      edit,
      seconds,
      chapters,
      poster: (middle.start + (middle.frames * 1000 * 0.8) / edit.fps) / 1000,
      drawn: missing.map(({ placement }) => placement.shot.id),
      problems,
      narrated: speeches.size > 0,
    };
  }

  async #drawn(options: MakeOptions & { edit: DrawnEdit }, work: string) {
    const { edit } = options;
    const html = await Bun.file(
      join(options.folder, "pages", edit.page),
    ).text();
    const speech: Speech[] = [];
    if (options.speak)
      for (const line of edit.narration)
        speech.push({ at: line.at, samples: await options.speak(line.text) });
    const silent = join(work, "silent.mp4");
    const frames = Math.max(1, Math.round(edit.seconds * edit.fps));
    const problems: string[] = [];
    await this.renderer.run({ html }, options.signal, async (drawer) => {
      let done = 0;
      await this.#encode(
        options,
        drawer,
        silent,
        frames,
        (frame) => frame / edit.fps,
        () => {
          done++;
          if (done % 10 === 0)
            options.progress("Drawing the video", done / frames);
        },
      );
      problems.push(...drawer.problems);
    });
    const listing = join(work, "parts.txt");
    await writeFile(listing, `file '${silent.replaceAll("'", "'\\''")}'`);
    await this.#join(
      options,
      listing,
      work,
      toWav(mixTrack(frames / edit.fps, edit.sounds, edit.look, speech)),
    );
    await rm(listing);
    await rm(silent);
    return {
      edit,
      seconds: frames / edit.fps,
      chapters: [...edit.chapters],
      poster: Math.min(edit.seconds * 0.6, edit.seconds - 0.1),
      drawn: ["all"],
      problems: [...new Set(problems)],
      narrated: speech.length > 0,
    };
  }

  async #join(
    options: MakeOptions,
    listing: string,
    work: string,
    wav: Uint8Array,
  ) {
    const sound = join(work, "sound.wav");
    await writeFile(sound, wav);
    options.progress("Finishing the video", 1);
    await this.#ffmpeg(
      options.chat,
      [
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        listing,
        "-i",
        sound,
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-c:v",
        "copy",
        "-bsf:v",
        `setts=pts=N*${90_000 / options.edit.fps}:dts=N*${90_000 / options.edit.fps}:duration=${90_000 / options.edit.fps}`,
        "-video_track_timescale",
        "90000",
        // The default coder can loop forever on short clicks over silence.
        "-ac",
        "2",
        "-c:a",
        "aac",
        "-aac_coder",
        "fast",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        join(work, "video.mp4"),
      ],
      options.signal,
    );
    await rm(sound);
  }

  /** Pictures from a finished video, for the agent to check its own work. */
  async stills(
    chat: string,
    file: string,
    times: readonly number[],
    width = 960,
  ): Promise<{ at: number; data: string }[]> {
    const folder = join(
      file,
      "..",
      `.stills-${crypto.randomUUID().slice(0, 8)}`,
    );
    await mkdir(folder);
    try {
      return await Promise.all(
        times.map(async (at, index) => {
          const out = join(folder, `${index}.jpg`);
          await this.#ffmpeg(
            chat,
            [
              "-ss",
              Math.max(0, at).toFixed(3),
              "-i",
              file,
              "-frames:v",
              "1",
              "-vf",
              `scale=${width}:-2`,
              "-q:v",
              "4",
              out,
            ],
            new AbortController().signal,
          );
          return {
            at,
            data: Buffer.from(await Bun.file(out).arrayBuffer()).toString(
              "base64",
            ),
          };
        }),
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** How long a video file lasts, in seconds. */
  async length(chat: string, file: string): Promise<number> {
    const child = this.processes.start(
      [
        need("ffprobe"),
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        file,
      ],
      {
        role: "encoder",
        name: "ffprobe",
        chat,
        stdin: "ignore",
        stdout: "pipe",
      },
    );
    const seconds = Number((await new Response(child.stdout).text()).trim());
    if (!(seconds > 0))
      throw new Refusal(
        "That file is not a video that can be read.",
        "invalid",
      );
    return seconds;
  }

  /** Any sound file as plain samples. */
  async decode(
    chat: string,
    sound: Uint8Array,
    folder: string,
  ): Promise<Float32Array> {
    const name = join(folder, `.speech-${crypto.randomUUID().slice(0, 8)}`);
    await writeFile(name, sound);
    try {
      await this.#ffmpeg(
        chat,
        [
          "-i",
          name,
          "-f",
          "f32le",
          "-ac",
          "1",
          "-ar",
          String(SAMPLE_RATE),
          `${name}.pcm`,
        ],
        new AbortController().signal,
      );
      return new Float32Array(await Bun.file(`${name}.pcm`).arrayBuffer());
    } finally {
      await rm(name, { force: true });
      await rm(`${name}.pcm`, { force: true });
    }
  }
}

/** Where each JPEG in a row of them begins. Inside a JPEG, these two bytes never follow each other. */
export async function pictureStarts(file: Blob): Promise<number[]> {
  const starts: number[] = [];
  let offset = 0;
  // The last two bytes of the part before, because a beginning can lie across two parts.
  let rest = new Uint8Array(0);
  // Raw footage can be larger than the memory, so it is never here as a whole.
  for await (const part of file.stream()) {
    const data = new Uint8Array(rest.length + part.length);
    data.set(rest);
    data.set(part, rest.length);
    for (
      let i = data.indexOf(0xff);
      i >= 0 && i < data.length - 2;
      i = data.indexOf(0xff, i + 1)
    )
      if (data[i + 1] === 0xd8 && data[i + 2] === 0xff) starts.push(offset + i);
    rest = data.slice(-2);
    offset += data.length - rest.length;
  }
  return starts;
}

/** Removes half-finished work that a crash left in a chat's folder. */
export async function tidy(folder: string) {
  const videos = join(folder, "videos");
  if (existsSync(videos))
    for (const id of await foldersIn(videos)) {
      for (const name of await readdir(join(videos, id)))
        if (name.startsWith(".new-"))
          await rm(join(videos, id, name), { recursive: true, force: true });
      const parts = join(videos, id, "parts");
      if (existsSync(parts))
        for (const name of await readdir(parts))
          if (name.endsWith(".part.mp4"))
            await rm(join(parts, name), { force: true });
    }
  const footage = join(folder, "footage");
  if (existsSync(footage))
    for (const id of await foldersIn(footage)) {
      const at = join(footage, id);
      if (!existsSync(join(at, "take.json")))
        await rm(at, { recursive: true, force: true });
      else
        for (const name of await readdir(at))
          if (/\.part(\.mp4)?$/.test(name))
            await rm(join(at, name), { force: true });
    }
}
