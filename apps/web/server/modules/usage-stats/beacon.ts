export type CountMetric = 'chapter' | 'translation' | 'search' | 'feature';
export interface BeaconCountEvent { metric: CountMetric; key: string }
export interface ParsedBeacon {
  views: number;
  events: BeaconCountEvent[];
  lang?: string;
  referrer?: string;
}

const MAX_BYTES = 4096;
const MAX_EVENTS = 50;
const MAX_VIEWS = 10;
const TR_RE = /^[A-Za-z0-9_.-]{1,24}$/;
/**
 * Feature ids the client may report: app ids (study, quiz, present, games) and pane ids
 * (host-panes plus module manifests), in the kebab-case the client sends, plus the few
 * non-pane tools it reports. Anything else is dropped, so a client cannot invent keys.
 */
export const FEATURE_IDS: ReadonlySet<string> = new Set([
  'study', 'quiz', 'present', 'games', 'memory', 'commentary', 'dictionary', 'interlinear',
  'timeline', 'genealogy', 'xref-graph', 'word-study', 'similar', 'audio', 'measures',
  'keyword-marks', 'downloads', 'notifications', 'reading-plans', 'search', 'notes',
  'highlights', 'settings', 'topics',
]);
/** Chapters per book (KJV versification), book 1 = Genesis: bounds the chapter key space to 1189. */
const CHAPTER_COUNTS: readonly number[] = [
  50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150, 31,
  12, 8, 66, 52, 5, 48, 12, 14, 3, 9, 1, 4, 7, 3, 3, 3, 2, 14, 4, 28,
  16, 24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5,
  3, 5, 1, 1, 1, 22,
];
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const HOST_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const SEARCH_KEYS = new Set(['keyword', 'semantic', 'strongs', 'reference']);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const isIntIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

function cleanReferrer(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  let h = v.toLowerCase();
  if (h.startsWith('www.')) h = h.slice(4);
  if (h.length < 1 || h.length > 100 || !HOST_RE.test(h) || h.includes('..')) return undefined;
  return h;
}

/** Parses and validates a beacon. Only fixed shapes are accepted; free text is never read. */
export interface ParseOptions {
  /** Maps a reported translation to its installed canonical abbreviation, or undefined to drop it. */
  translationOf?: (tr: string) => string | undefined;
}

export function parseBeacon(body: unknown, opts: ParseOptions = {}): ParsedBeacon | null {
  let obj: unknown = body;
  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > MAX_BYTES) return null;
    try {
      obj = JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (!isObj(obj) || obj.v !== 1) return null;
  if (!Array.isArray(obj.events) || obj.events.length > MAX_EVENTS) return null;

  let views = 0;
  const events: BeaconCountEvent[] = [];
  for (const e of obj.events) {
    if (!isObj(e)) continue;
    switch (e.t) {
      case 'view':
        if (views < MAX_VIEWS) views++;
        break;
      case 'chapter':
        if (isIntIn(e.b, 1, 66) && isIntIn(e.c, 1, CHAPTER_COUNTS[e.b - 1]!)) {
          events.push({ metric: 'chapter', key: `${e.b}.${e.c}` });
          if (typeof e.tr === 'string' && TR_RE.test(e.tr)) {
            const tr = opts.translationOf ? opts.translationOf(e.tr) : e.tr;
            if (tr) events.push({ metric: 'translation', key: tr });
          }
        }
        break;
      case 'search':
        if (typeof e.k === 'string' && SEARCH_KEYS.has(e.k)) events.push({ metric: 'search', key: e.k });
        break;
      case 'feature':
        if (typeof e.k === 'string' && FEATURE_IDS.has(e.k)) events.push({ metric: 'feature', key: e.k });
        break;
      default:
        break;
    }
  }
  if (views === 0 && events.length === 0) return null;

  const out: ParsedBeacon = { views, events };
  if (typeof obj.lang === 'string' && LANG_RE.test(obj.lang)) out.lang = obj.lang;
  const ref = cleanReferrer(obj.ref);
  if (ref) out.referrer = ref;
  return out;
}
