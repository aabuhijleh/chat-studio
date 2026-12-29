const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** Slow at both ends. The recorder moves the real pointer along this same curve. */
export const ease = (share: number) => {
  const p = clamp(share);
  return p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
};

/** Eased progress from 0 to 1, starting at `from` and lasting `length`. */
export const progress = (time: number, from: number, length: number) =>
  length <= 0 ? Number(time >= from) : ease((time - from) / length);

export const mix = (a: number, b: number, p: number) => a + (b - a) * p;
