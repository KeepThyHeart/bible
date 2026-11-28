/** One-line summaries of record payloads for Recently deleted, note history and Activity (0235 section 5). Pure; never logs. */

const SUMMARY_MAX = 60;
const TEXT_MAX = 4000;

const VERSE_TYPES: ReadonlySet<string> = new Set([
  'user_text_markup', 'note_verse_link', 'content_verse_link', 'verse_link',
]);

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

function range(d: Record<string, unknown>): string | undefined {
  const a = d.verse_id_start, b = d.verse_id_end;
  if (a === undefined || a === null) return undefined;
  return b === undefined || b === null || b === a ? String(a) : `${String(a)}-${String(b)}`;
}

/** The summary line of a record: the title, name or verse range; the type when nothing better exists. */
export function summarize(type: string, d: Record<string, unknown>): string {
  switch (type) {
    case 'user_note': {
      const title = str(d.title);
      if (title) return clip(stripTags(title), SUMMARY_MAX);
      const body = typeof d.content === 'string' ? stripTags(d.content) : '';
      return body ? clip(body, SUMMARY_MAX) : type;
    }
    case 'collection': return str(d.name) ?? type;
    case 'journal_entry':
    case 'prayer_item': return str(d.title) ? clip(str(d.title)!, SUMMARY_MAX) : type;
    default:
      if (VERSE_TYPES.has(type)) return range(d) ?? type;
      return type;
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
