import type { Look } from "@chat-studio/contracts";
import { clickSamples, SAMPLE_RATE } from "@chat-studio/film";

export interface Speech {
  /** Seconds from the start of the video. */
  at: number;
  samples: Float32Array;
}

/** One sound track: a click at each moment in `clicks` (in seconds), and speech over it. */
export function mixTrack(
  seconds: number,
  clicks: readonly number[],
  look: Pick<Look, "sound" | "soundOn" | "volume">,
  speech: readonly Speech[] = [],
): Float32Array {
  const track = new Float32Array(Math.ceil(seconds * SAMPLE_RATE));
  const add = (at: number, samples: Float32Array, gain: number) => {
    const from = Math.round(at * SAMPLE_RATE);
    for (let i = 0; i < samples.length && from + i < track.length; i++)
      if (from + i >= 0) track[from + i]! += samples[i]! * gain;
  };
  if (look.soundOn && look.volume > 0) {
    const click = clickSamples(look.sound);
    // Clicks sit under a voice, not over it.
    const gain = (look.volume / 100) * (speech.length > 0 ? 0.7 : 1.3);
    for (const at of clicks) add(at, click, gain);
  }
  for (const { at, samples } of speech) add(at, samples, 1);
  return track;
}

export function toWav(track: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + track.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) =>
    bytes.set(new TextEncoder().encode(value), at);
  text(0, "RIFF");
  view.setUint32(4, 36 + track.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, track.length * 2, true);
  for (let i = 0; i < track.length; i++)
    view.setInt16(
      44 + i * 2,
      Math.max(-1, Math.min(1, track[i]!)) * 32_767,
      true,
    );
  return bytes;
}
