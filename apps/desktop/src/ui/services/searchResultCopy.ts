/**
 * Copying verses straight from the search results, in the user's current copy format.
 *
 * The Copy Passage dialog stays the place to choose a format; this is the one-step version for a result
 * row: it fetches the result's verses, renders them with the format the dialog last used (and that
 * format's saved options), and writes the same plain / HTML clipboard pair the dialog's Copy writes.
 * Nothing here touches the Bible pane's navigation or selection.
 */

import {
  copyToClipboard,
  getLastUsedPassageFormatId,
} from './verseCopyService';
import {
  isPassageMarkupFormat,
  loadActiveTemplateText,
  loadAdvancedCopyOptions,
  passageMarkupToHtml,
  passageMarkupToSourceText,
  renderCopyTemplate,
  renderPassageMarkup,
  type PassageMarkupLabels,
} from './copyFormats';
import { buildVerseContext, formatExpansion, loadInsertOptions } from './verseExpansionService';
import { remapVersesForDisplay } from '@bible/core/browser';
import { getReferenceNumbering } from './referenceNumbering';
import { getVersesCached, type CachedVerse } from './verseFetchCache';

/** The part of a search result a copy needs. */
export interface CopyableResult {
  verseId: number;
  verseIds?: number[];
  /** A whole span (an Ideas paragraph): every verse from `verseId` to here. */
  endVerseId?: number;
  module?: string;
}

/**
 * The passages behind some results, in the order given.
 *
 * Each result's own verses are one passage (a multi-verse result is fetched as the range between its
 * first and last verse and narrowed to the verses it names, so a proximity hit never drags in the verses
 * between its matches). Neighbouring results that continue each other (the next verse of the same chapter)
 * merge into one passage, and a verse already copied by an earlier result is not repeated.
 */
export async function fetchResultPassages(
  results: CopyableResult[],
  fallbackModule: string,
): Promise<{ passages: CachedVerse[][]; module: string }> {
  const module = results[0]?.module || fallbackModule;
  if (!module) return { passages: [], module };
  const perResult = await Promise.all(
    results.map(async (result) => {
      if (result.endVerseId && result.endVerseId > result.verseId) {
        return getVersesCached(module, result.verseId, result.endVerseId);
      }
      const wanted = new Set(result.verseIds?.length ? result.verseIds : [result.verseId]);
      const ids = [...wanted];
      const fetched = await getVersesCached(module, Math.min(...ids), Math.max(...ids));
      return fetched.filter(v => wanted.has(v.verse_id));
    }),
  );
  return { passages: mergePassages(perResult), module };
}

/** Join result spans into passages: drop repeats, merge a span that continues the one before it. */
export function mergePassages(spans: CachedVerse[][]): CachedVerse[][] {
  const seen = new Set<number>();
  const passages: CachedVerse[][] = [];
  for (const span of spans) {
    const fresh = span.filter(v => !seen.has(v.verse_id));
    if (fresh.length === 0) continue;
    for (const v of fresh) seen.add(v.verse_id);
    const prev = passages[passages.length - 1];
    const last = prev?.[prev.length - 1];
    const first = fresh[0];
    if (last && last.book_number === first.book_number && last.chapter === first.chapter && first.verse === last.verse + 1) {
      prev.push(...fresh);
    } else {
      passages.push([...fresh]);
    }
  }
  return passages;
}

/** The verses behind some results as one flat list (document order for a single result), without duplicates. */
export async function fetchResultVerses(
  results: CopyableResult[],
  fallbackModule: string,
): Promise<{ verses: CachedVerse[]; module: string }> {
  const { passages, module } = await fetchResultPassages(results, fallbackModule);
  return { verses: passages.flat(), module };
}

/**
 * The clipboard pair for these passages in the format the copy dialog last used.
 *
 * Each passage is rendered on its own, so each gets its own reference by the format's rules; they are
 * joined by a blank line (plain text) or as separate blocks (HTML). One passage renders exactly as it
 * always did. A flat verse list counts as one passage.
 */
export function buildCopyPayload(
  passages: CachedVerse[][] | CachedVerse[],
  translation: string,
  labels: PassageMarkupLabels,
): { text: string; html?: string } {
  const groups: CachedVerse[][] = passages.length > 0 && Array.isArray(passages[0])
    ? (passages as CachedVerse[][])
    : [passages as CachedVerse[]];
  const parts = groups.filter(g => g.length > 0).map(g => buildPassagePayload(g, translation, labels));
  if (parts.length <= 1) return parts[0] ? { text: parts[0].text, html: parts[0].html } : { text: '' };
  const text = parts.map(p => p.text.replace(/\n+$/, '')).join('\n\n');
  const anyHtml = parts.some(p => p.html !== undefined);
  if (!anyHtml) return { text };
  const blocks = parts.map(p => `<div style="margin: 0 0 1em 0;">${p.htmlBody ?? escapeHtmlText(p.text).split('\n').join('<br>\n')}</div>`);
  return { text, html: `<div style="font-family: serif; font-size: 14px; line-height: 1.6;">${blocks.join('\n')}</div>` };
}

function escapeHtmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** One passage: the clipboard pair, plus the bare HTML body for composing several. */
function buildPassagePayload(
  kjvVerses: CachedVerse[],
  translation: string,
  labels: PassageMarkupLabels,
): { text: string; html?: string; htmlBody?: string } {
  // Labels use the app-wide display numbers; the ids stay KJV (remapping is idempotent).
  const verses = remapVersesForDisplay(kjvVerses, getReferenceNumbering());
  const formatId = getLastUsedPassageFormatId();
  const options = loadInsertOptions(formatId);
  const advanced = loadAdvancedCopyOptions();
  const ctx = buildVerseContext(verses, translation);
  const bold = isPassageMarkupFormat(formatId) && !!options.boldReferences;
  const rich = (options.wordsOfChristInRed || bold) && !advanced.markdown;

  let output: string;
  if (formatId === 'template') {
    output = renderCopyTemplate(loadActiveTemplateText(), verses, ctx, options);
  } else if (isPassageMarkupFormat(formatId)) {
    output = passageMarkupToSourceText(renderPassageMarkup(verses, ctx, formatId, options, labels), {
      markdown: advanced.markdown,
      blockQuote: advanced.textFormat === 'blockquote',
      richText: rich,
    });
  } else {
    output = formatExpansion(verses, translation, formatId, options);
  }

  // Only rich output is HTML; plain output is verse text and must not be parsed as markup.
  let text = output;
  if (rich) {
    const tmp = document.createElement('div');
    tmp.innerHTML = output;
    text = tmp.textContent || output;
  }

  let html: string | undefined;
  let htmlBody: string | undefined;
  if (rich && formatId !== 'template') {
    const body = isPassageMarkupFormat(formatId)
      ? passageMarkupToHtml(renderPassageMarkup(verses, ctx, formatId, options, labels))
      : output.split('\n').join('<br>\n');
    htmlBody = body;
    html = `<div style="font-family: serif; font-size: 14px; line-height: 1.6;">${body}</div>`;
  }
  return { text, html, htmlBody };
}

/** Fetch, format and copy. Resolves false when there was nothing to copy or the clipboard refused. */
export async function copySearchResults(
  results: CopyableResult[],
  fallbackModule: string,
  labels: PassageMarkupLabels,
): Promise<boolean> {
  const { passages, module } = await fetchResultPassages(results, fallbackModule);
  if (passages.length === 0) return false;
  const { text, html } = buildCopyPayload(passages, module, labels);
  return copyToClipboard(text, html);
}

