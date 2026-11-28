/** One-line summaries of record payloads for Recently deleted, note history and Activity (0235 section 5). Pure; never logs. */

const SUMMARY_MAX = 60;
const TEXT_MAX = 4000;

const TOKEN_OPEN = '\u27E6v:';
const TOKEN_CLOSE = '\u27E7';
const TOKEN_RE = /\u27E6v:(\d+)(?:-(\d+))?\u27E7/g;

/** A verse reference inside a summary, left for the host to name in its own language (see `expandVerseTokens`). */
export function verseToken(start: unknown, end?: unknown): string | undefined {
  const a = verseNum(start);
  if (a === undefined) return undefined;
  const b = verseNum(end);
  return `${TOKEN_OPEN}${a}${b === undefined || b === a ? '' : `-${b}`}${TOKEN_CLOSE}`;
}

function verseNum(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * Replaces the verse tokens in a summary by `format(start, end)` (a reference such as "Genesis 1:3-5").
 * Hosts pass their localized book-name formatter; a summary without tokens is returned unchanged.
 */
export function expandVerseTokens(text: string, format: (start: number, end: number | undefined) => string): string {
  return text.replace(TOKEN_RE, (_m, a: string, b?: string) => format(Number(a), b === undefined ? undefined : Number(b)));
}

/** Removes HTML / markup tags and collapses whitespace. */
export function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function clip(s: string, n: number): string {
  const a = Array.from(s);
  return a.length > n ? `${a.slice(0, n).join('')}…` : s;
}

function range(d: Record<string, unknown>, a = 'verse_id_start', b = 'verse_id_end'): string | undefined {
  return verseToken(d[a], d[b]);
}

function clipped(v: unknown): string | undefined {
  const t = str(v);
  return t ? clip(stripTags(t), SUMMARY_MAX) || undefined : undefined;
}

/** Desktop `.bn` note file: the note's title, else its file name without the extension. */
function bnSummary(d: Record<string, unknown>): string {
  const bn = d.bn && typeof d.bn === 'object' ? (d.bn as Record<string, unknown>) : {};
  const title = clipped(bn.title);
  if (title) return title;
  const p = typeof d.path === 'string' ? d.path : '';
  const base = p.split(/[\\/]/).pop()!.replace(/\.bn$/i, '').trim();
  return base ? clip(base, SUMMARY_MAX) : '';
}

/**
 * The summary line of a record: the title, name or verse reference (as a verse token); the empty string when the
 * record has nothing to show (hosts then show the type label).
 */
export function summarize(type: string, d: Record<string, unknown>): string {
  switch (type) {
    case 'user_note': {
      const text = clipped(d.title) ?? clipped(d.content) ?? '';
      const ref = range(d);
      if (!ref) return text;
      return text ? `${text} (${ref})` : ref;
    }
    case 'bn.file': return bnSummary(d);
    case 'collection': case 'user_commentary': case 'reading_plan': case 'memory_collection':
      return clipped(d.name) ?? '';
    case 'journal_entry': case 'prayer_item': return clipped(d.title) ?? '';
    case 'prayer_update': return clipped(d.update_text) ?? '';
    case 'pinned_item': return clipped(d.title) ?? clipped(d.reference_text) ?? range(d) ?? '';
    case 'user_text_markup': case 'note_verse_link': case 'content_verse_link': case 'verse_link':
    case 'reading_plan_passage':
      return range(d) ?? '';
    case 'user_cross_reference': return range(d, 'from_verse_id_start', 'from_verse_id_end') ?? '';
    case 'memory_passage': return clipped(d.reference) ?? range(d, 'start_verse_id', 'end_verse_id') ?? '';
    default: return '';
  }
}

/** The text of a version for the note-history diff: notes give title and content; other types their summary. */
export function versionText(type: string, d: Record<string, unknown>): string {
  if (type === 'user_note') {
    const title = str(d.title) ? stripTags(str(d.title)!) : '';
    const body = typeof d.content === 'string' ? stripTags(d.content) : '';
    return clip([title, body].filter(Boolean).join('\n'), TEXT_MAX);
  }
  return summarize(type, d);
}
