const DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);

export const fmtNum = (n: number): string => n.toLocaleString('en-US');

/** "Oct 30" */
export function fmtShort(d: string): string {
  const t = new Date(ms(d));
  return `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}`;
}
/** "Sat, Nov 21, 2026" */
export function fmtLong(d: string): string {
  const t = new Date(ms(d));
  return `${WEEKDAYS[t.getUTCDay()]}, ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}, ${t.getUTCFullYear()}`;
}
/** "Nov 22 – Nov 28, 2026", or "Nov 28, 2026" for one day. */
export function fmtRange(from: string, to: string): string {
  const y = to.slice(0, 4);
  if (from === to) return `${fmtShort(to)}, ${y}`;
  const fy = from.slice(0, 4) !== y ? `, ${from.slice(0, 4)}` : '';
  return `${fmtShort(from)}${fy} – ${fmtShort(to)}, ${y}`;
}

export function addDays(d: string, n: number): string {
  return new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
}
export function dayCount(from: string, to: string): number {
  return Math.round((ms(to) - ms(from)) / DAY) + 1;
}

export type Preset = 'yesterday' | '7d' | '30d' | '90d' | 'custom';
export const PRESETS: Array<[Preset, string]> = [
  ['yesterday', 'Yesterday'], ['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['custom', 'Custom…'],
];
const PRESET_DAYS: Record<Exclude<Preset, 'custom'>, number> = { yesterday: 1, '7d': 7, '30d': 30, '90d': 90 };

/** Ranges end on `latest` (yesterday): the server never returns a day that is still open. */
export function presetRange(p: Exclude<Preset, 'custom'>, latest: string): { from: string; to: string } {
  return { from: addDays(latest, 1 - PRESET_DAYS[p]), to: latest };
}

export interface Delta { text: string; dir: 'up' | 'down' | 'flat' }
export function delta(cur: number, prev: number | undefined): Delta | null {
  if (prev === undefined) return null;
  if (prev === 0) return cur === 0 ? { text: '0%', dir: 'flat' } : { text: 'new', dir: 'up' };
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return { text: '0%', dir: 'flat' };
  return { text: `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%`, dir: pct > 0 ? 'up' : 'down' };
}

export function pct(n: number, total: number): string {
  return total > 0 ? `${Math.round((n / total) * 100)}%` : '0%';
}

const LANGS = (() => {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; }
})();
export function langName(code: string): string {
  if (code === 'other') return 'Other';
  try { return LANGS?.of(code) ?? code; } catch { return code; }
}

const TITLE_FIX: Record<string, string> = {
  keyword: 'Keyword', reference: 'Reference lookup', semantic: 'Semantic (Ideas)', strongs: "Strong's numbers", topics: 'Topics',
  direct: 'Direct / none', other: 'Other', phone: 'Phone', computer: 'Computer', tablet: 'Tablet',
};
export function keyLabel(key: string): string {
  if (TITLE_FIX[key]) return TITLE_FIX[key];
  return /^[a-z][a-z0-9-]*$/.test(key) ? key.charAt(0).toUpperCase() + key.slice(1).replace(/-/g, ' ') : key;
}
