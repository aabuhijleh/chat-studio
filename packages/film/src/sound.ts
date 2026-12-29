import type { ClickSound } from "@chat-studio/contracts";

export const SAMPLE_RATE = 44_100;
export const CLICK_SECONDS = 0.14;

/** A click made from math, so the app and the videos share one sound and ship no audio files. */
export function clickSamples(sound: ClickSound): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(SAMPLE_RATE * CLICK_SECONDS);
  let noise = 1;
  let smooth = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / SAMPLE_RATE;
    noise = (noise * 16_807) % 2_147_483_647;
    smooth +=
      (noise / 1_073_741_823 - 1 - smooth) * (sound === "soft" ? 0.18 : 0.6);
    const tick = (at: number, decay: number) =>
      t < at ? 0 : Math.exp(-(t - at) * decay);
    samples[i] =
      sound === "pop"
        ? Math.sin(2 * Math.PI * (420 * t + 1800 * t * t)) * tick(0, 38) * 0.6
        : sound === "mouse"
          ? smooth * (tick(0, 620) * 0.9 + tick(0.075, 700) * 0.55)
          : smooth * tick(0, 260) * 1.1 +
            Math.sin(2 * Math.PI * 170 * t) * tick(0, 75) * 0.35;
  }
  return samples;
}
