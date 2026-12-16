/**
 * Axis ticks for a bar chart: round values from 0 up to a rounded maximum that covers `max`,
 * e.g. niceTicks(144) -> [0, 40, 80, 120, 160]. `count` is the wanted number of intervals (approximate).
 */
export function niceTicks(max: number, count = 4): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 1];
  const raw = max / Math.max(1, count);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / pow;
  // 1, 2, 4, 5, 10 times a power of ten (4 gives 0/40/80/120/160).
  const mult = [1, 2, 4, 5, 10].find((m) => frac <= m + 1e-9) ?? 10;
  const step = Math.max(1, mult * pow);
  const ticks: number[] = [];
  for (let v = 0; ; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6);
    if (v >= max) break;
  }
  return ticks;
}
