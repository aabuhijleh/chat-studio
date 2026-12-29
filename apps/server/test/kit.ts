import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Processes } from "../src/instance/processes";
import { type Log, LogFile } from "../src/log";
import { find } from "../src/os/resolver";

export const ROOT = join(import.meta.dir, "../../..");

/** A folder that goes away when the test is over. */
export function scratch(name = "studio") {
  const path = mkdtempSync(join(tmpdir(), `chat-${name}-`));
  return {
    path,
    [Symbol.asyncDispose]: () => rm(path, { recursive: true, force: true }),
  };
}

export function bench(path: string): { processes: Processes; log: Log } {
  const log = new LogFile(join(path, "logs")).logger();
  return {
    processes: new Processes(path, `test-${crypto.randomUUID()}`, log),
    log,
  };
}

export interface AppLog {
  at: number;
  window: string;
  what: string;
  on?: string;
  x?: number;
  y?: number;
  stamp?: number;
}

/** Starts the two-window test app on a free port. */
export async function testApp(name = "Ledger") {
  const child = Bun.spawn(
    [
      process.execPath,
      join(ROOT, "apps/test-app/src/server.ts"),
      "--port",
      "0",
      "--name",
      name,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  let url = "";
  for await (const part of child.stdout) {
    url = /http:\S+/.exec(new TextDecoder().decode(part))?.[0] ?? "";
    if (url) break;
  }
  return {
    url,
    pid: child.pid,
    log: async () => (await (await fetch(`${url}log`)).json()) as AppLog[],
    reset: () => fetch(`${url}reset`, { method: "POST" }),
    [Symbol.asyncDispose]: async () => {
      child.kill();
      await child.exited;
    },
  };
}

export async function probe(file: string) {
  const text =
    await Bun.$`${find("ffprobe")} -v error -count_frames -show_entries stream=codec_type,codec_name,width,height,nb_read_frames,avg_frame_rate,duration,pix_fmt,color_space -of json ${file}`.text();
  const { streams } = JSON.parse(text) as {
    streams: Record<string, string | number>[];
  };
  return {
    video: streams.find((each) => each.codec_type === "video")!,
    audio: streams.find((each) => each.codec_type === "audio"),
  };
}

/** One picture of a video as raw RGB. */
export async function pixels(
  file: string,
  seconds: number,
  width: number,
  height: number,
) {
  const data = new Uint8Array(
    await Bun.$`${find("ffmpeg")} -v error -ss ${Math.max(0, seconds).toFixed(4)} -i ${file} -frames:v 1 -vf scale=${width}:${height} -f rawvideo -pix_fmt rgb24 pipe:1`
      .quiet()
      .arrayBuffer(),
  );
  return {
    data,
    at: (x: number, y: number) => {
      const i = (Math.round(y) * width + Math.round(x)) * 3;
      return [data[i]!, data[i + 1]!, data[i + 2]!] as const;
    },
  };
}

/** The sound of a video as samples from -1 to 1. */
export async function sound(file: string, rate = 44_100) {
  return new Float32Array(
    await Bun.$`${find("ffmpeg")} -v error -i ${file} -ac 1 -ar ${rate} -f f32le pipe:1`
      .quiet()
      .arrayBuffer(),
  );
}
