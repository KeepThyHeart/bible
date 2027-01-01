// The size line of a badge: about how many hours it takes and over how many weeks (design section 7 and 9).
//
// The same formula is written in TypeScript in packages/core/src/Explore/size.ts. The two must agree: change both
// together. The number only needs to be about right.
//
//   minutes of a section = its planned minutes (else steps x 5) x 1.1 (a tenth for questions that return) + its three section reviews
//   patch  = required sections + the average elective x electives of level 1, plus the stages of level 1
//   level n (a star) = the same with that level's electives, plus the stages of level 1 and every star review up to n
//   range of the patch = the cheapest and the dearest choice of electives
//   weeks  = hours / 3.5 (half an hour a day, five to seven days a week), rounded up, and never under the
//            shortest possible time (the waits between reviews and stages)
//
// `badge`: { sections: [{ key, required, steps, reviewMinutes }], levels: [{ level, electives, stages: [{ minutes, needsReviews, gapDays }] }] }

export const MINUTES_PER_STEP = 5;
export const RETURN_FACTOR = 1.1;
export const HOURS_PER_WEEK = 3.5;
const REVIEW_DAY = [0, 1, 3, 7]; // days after a section is finished that its 1st, 2nd and 3rd review fall due

export const sectionMinutes = (s) => (s.minutes ?? s.steps * MINUTES_PER_STEP) * RETURN_FACTOR + 3 * (s.reviewMinutes ?? 0);

export function sizeOf(badge) {
  const required = badge.sections.filter((s) => s.required);
  const electives = badge.sections.filter((s) => !s.required).map(sectionMinutes).sort((a, b) => a - b);
  const base = required.reduce((n, s) => n + sectionMinutes(s), 0);
  const avg = electives.length ? electives.reduce((a, b) => a + b, 0) / electives.length : 0;
  const levels = [...badge.levels].sort((a, b) => a.level - b.level);
  const stageMinutes = (l) => (l?.stages ?? []).reduce((n, s) => n + s.minutes, 0);
  const first = levels[0];
  const out = { hours: {}, range: [0, 0], weeks: 0, minDays: 0 };
  let stars = 0;
  for (const l of levels) {
    if (l.level > 1) stars += stageMinutes(l);
    out.hours[l.level] = (base + avg * l.electives + stageMinutes(first) + stars) / 60;
  }
  if (first) {
    const n = Math.min(first.electives, electives.length);
    const cheap = electives.slice(0, n).reduce((a, b) => a + b, 0), dear = electives.slice(electives.length - n).reduce((a, b) => a + b, 0);
    out.range = [(base + cheap + stageMinutes(first)) / 60, (base + dear + stageMinutes(first)) / 60];
  }
  // Shortest time: the day each stage can open, from the reviews it needs and the gap after the stage before.
  let day = 0;
  for (const s of first?.stages ?? []) day = Math.max(day + s.gapDays, REVIEW_DAY[Math.min(3, s.needsReviews)] ?? 0);
  out.minDays = day;
  out.weeks = Math.max(Math.ceil((out.hours[1] ?? 0) / HOURS_PER_WEEK), Math.ceil(day / 7), 1);
  return out;
}

const NAMES = { 2: 'silver', 3: 'gold' };

/** One printable line, e.g. `patch 12.0 h (10.3-13.7), about 4 weeks; silver 16 h; gold 22 h`. */
export function sizeLine(badge) {
  const s = sizeOf(badge);
  const parts = [`patch ${s.hours[1]?.toFixed(1)} h (${s.range[0].toFixed(1)}-${s.range[1].toFixed(1)}), about ${s.weeks} week${s.weeks === 1 ? '' : 's'}`];
  for (const level of Object.keys(s.hours).map(Number).filter((n) => n > 1)) parts.push(`${NAMES[level] ?? `level ${level}`} ${Math.round(s.hours[level])} h`);
  return parts.join('; ');
}
