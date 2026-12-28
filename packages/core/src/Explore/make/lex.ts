/**
 * Words, numbers and the forms of a catalog entry in a verse (design-content.md section 2). Ported from
 * `round2/lib/common.mjs`. Everything is pure and deterministic. Small words come from the app's per-language
 * list (`MakeEnv.smallWords`); English is the default.
 */
import type { CatalogEntry } from '../content';

export const GAP = '_____';

export const fold = (s: string): string =>
  String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2019']/g, "'");
export const words = (s: string): string[] => fold(s).replace(/'/g, '').split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);

/** Small words of English and of the KJV's older forms. A language without a list of its own passes its list in `MakeEnv.smallWords`. */
export const ENGLISH_SMALL_WORDS: ReadonlySet<string> = new Set(
  `between thus whatsoever whosoever upward also all after again among any because been behold being cannot every furthermore however indeed many much neither now thereby therefore thereof therein though until while wherefore wherein whereof whether within without yes a an and are art as at be been before but by did do does doth even every for forth from go had has hast hath have he her here him himself his how i in into is it its let like may me mine more my neither no nor not now o of off on one only or our out over own saith saying said say shall shalt she so spake spoke such than that the thee their them then there thereof these they thine thing things this those thou through thy to unto up upon us very was we were what when where which who whom whose whoso why will with ye yea yet you your`.split(' '),
);

export const jaccard = (a: Iterable<string>, b: Iterable<string>): number => {
  const x = new Set(a), y = new Set(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / (x.size + y.size - n);
};

/** Content words and "alike" for one language. */
export class Lexicon {
  constructor(readonly small: ReadonlySet<string> = ENGLISH_SMALL_WORDS) {}
  content = (s: string): string[] => words(s).filter((w) => !this.small.has(w));
  isContent = (w: string): boolean => { const x = words(w).join(''); return x.length > 2 && !this.small.has(x); };
  /** Two verses so alike that a question on one could be answered with the other: over half of their content words shared. */
  alike = (a: string, b: string): boolean => jaccard(this.content(a), this.content(b)) > 0.5;
}

// ---- numbers (English words and digits) ----
const UNIT: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, one: 1 };
const TEN: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, threescore: 60, fourscore: 80 };
const ORD: Record<string, number> = { second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30, fortieth: 40, first: 1 };

export interface NumberHit { value: number; ordinal: boolean; start: number; end: number }

/** Every number written in a text, as digits or English words ("an hundred and fifty", "seven and twentieth", "threescore and ten"). */
export function numbersIn(text: string): NumberHit[] {
  const toks = [...text.matchAll(/\d[\d,]*(?:st|nd|rd|th)?|[A-Za-z]+/g)].map((m) => ({ w: m[0].toLowerCase(), s: m.index!, e: m.index! + m[0].length }));
  const out: NumberHit[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (/^\d/.test(t.w)) { out.push({ value: Number(t.w.replace(/\D/g, '')), ordinal: /[a-z]/.test(t.w), start: t.s, end: t.e }); continue; }
    let j = i, total = 0, cur = 0, last = Infinity, ordinal = false, n = 0, end = 0;
    if (/^an?$/.test(t.w)) { if (/^(hundred|thousand)$/.test(toks[i + 1]?.w ?? '')) { j = i + 1; cur = 1; } else continue; }
    for (; j < toks.length && !ordinal; j++) {
      let w = toks[j]!.w, k = j;
      if (n && j > 0 && /[,.;:!?\u2014\u201c\u201d]/.test(text.slice(toks[k - 1]!.e, toks[k]!.s))) break;
      if (w === 'and' && n) { k = j + 1; w = toks[k]?.w ?? ''; if (/[,.;:]/.test(text.slice(toks[j]!.s, toks[k]?.s ?? 0))) break; }
      if (w in UNIT || (w in ORD && ORD[w]! < 20)) { const v = UNIT[w] ?? ORD[w]!; if (last <= 19) break; cur += v; last = v; ordinal = w in ORD; }
      else if (w in TEN || w === 'twentieth' || w === 'thirtieth' || w === 'fortieth') { const v = TEN[w] ?? ORD[w]!; if (last < 10 && k !== j) cur += v; else if (last <= 90) break; else cur += v; last = last < 10 ? 1 : v; ordinal = w in ORD; }
      else if (w === 'hundred' || w === 'hundredth') { if (n && cur === 0) break; cur = (cur || 1) * 100; last = 100; ordinal = w === 'hundredth'; }
      else if (w === 'thousand') { total += (cur || 1) * 1000; cur = 0; last = 1000; }
      else break;
      j = k; n++; end = toks[j]!.e;
    }
    if (n) { const value = total + cur; if (value > 1) out.push({ value, ordinal, start: t.s, end }); while (i + 1 < toks.length && toks[i + 1]!.e <= end) i++; }
  }
  return out;
}

/** Numbers are always shown as digits: "150", "7th". */
export const showNumber = (v: number, ordinal: boolean): string =>
  ordinal ? `${v}${v % 100 > 10 && v % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][v % 10] ?? 'th'}` : v >= 10000 ? v.toLocaleString('en-US') : String(v);

/** The key a number has in the catalog: `n-150`, `n-7th` (ordinals read from the words carry `th`). */
export const numberKey = (value: number, ordinal: boolean): string => `n-${value}${ordinal ? 'th' : ''}`;

// ---- forms ----
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\u2019']/g, "[\u2019']").replace(/ /g, '\\s+').replace(/-/g, '[-\u2010-\u2014]');
const reCache = new Map<string, RegExp>();
export interface FormHit { start: number; end: number; text: string }

/** Where a form stands in a text, as a whole word. Names match capitals; other words do not. */
export function find(text: string, form: string, proper: boolean): FormHit[] {
  const k = `${proper}|${form}`;
  let re = reCache.get(k);
  if (!re) reCache.set(k, (re = new RegExp(`(?<![\\p{L}\\p{N}]|[\\p{L}][-\u2010-\u2013])${esc(form)}(?![\\p{L}\\p{N}]|[-\u2010-\u2013]\\p{L})`, proper ? 'gu' : 'giu')));
  re.lastIndex = 0;
  return [...text.matchAll(re)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, text: m[0] }));
}

/**
 * The forms of an entry to try in one Bible version: its own; else, when the module has no rows for this entry and
 * `tryAll` (the version has the catalog's language and no rows at all), every known form; else none (the gap is skipped).
 */
export const formsFor = (e: Pick<CatalogEntry, 'forms'>, uuid: string, tryAll: boolean): string[] =>
  e.forms[uuid] ?? (tryAll ? [...new Set(Object.values(e.forms).flat())] : []);

export function hits(e: CatalogEntry, text: string, uuid: string, tryAll: boolean): FormHit[] {
  const proper = e.type !== 'thing';
  const out: FormHit[] = [];
  for (const f of [...formsFor(e, uuid, tryAll)].sort((a, b) => b.length - a.length)) {
    for (const h of find(text, f, proper)) if (!out.some((o) => h.start < o.end && o.start < h.end)) out.push(h);
  }
  return out.sort((a, b) => a.start - b.start);
}

/** A stable small hash of an id, for splitting verses, lines and entries in three (section reviews). */
export function hash3(id: string | number): number {
  let h = 0x811c9dc5;
  for (const c of String(id)) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) % 3;
}
