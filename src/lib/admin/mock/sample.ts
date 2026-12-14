/**
 * Deterministic sample numbers for screens whose backend does not exist yet.
 * Seeded, so a page shows the same sample on every load (no flicker that
 * could be mistaken for live data). Every caller marks its output
 * `sample: true` and the screen shows the "Sample data" badge.
 */
export function seeded(seed: string) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    state ^= state >>> 16;
    return (state >>> 0) / 4294967296;
  };
}

/** A gently trending series of `length` points around `base`. */
export function sampleSeries(seed: string, length: number, base: number, drift = 0.01, noise = 0.08) {
  const random = seeded(seed);
  return Array.from({ length }, (_, index) => Math.max(0, Math.round(base * (1 + drift * index) * (1 + (random() - 0.5) * noise * 2))));
}
