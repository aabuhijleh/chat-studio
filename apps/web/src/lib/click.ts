import type { ClickSound } from "@chat-studio/contracts";
import { CLICK_SECONDS, clickSamples, SAMPLE_RATE } from "@chat-studio/film";

let context: AudioContext | undefined;

export function playClick(sound: ClickSound, volume: number) {
  if (volume === 0) return;
  context ??= new AudioContext();
  void context.resume();
  const buffer = context.createBuffer(
    1,
    SAMPLE_RATE * CLICK_SECONDS,
    SAMPLE_RATE,
  );
  buffer.copyToChannel(clickSamples(sound), 0);
  const source = context.createBufferSource();
  const gain = context.createGain();
  gain.gain.value = volume / 100;
  source.buffer = buffer;
  source.connect(gain).connect(context.destination);
  source.start();
}
