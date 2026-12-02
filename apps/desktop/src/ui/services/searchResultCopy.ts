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
import { getVersesCached, type CachedVerse } from './verseFetchCache';

/** The part of a search result a copy needs. */
export interface CopyableResult {
  verseId: number;
  verseIds?: number[];
  module?: string;
}

/**
 * The verses behind some results, in document order, without duplicates.
 *
 * A multi-verse result is fetched as the range between its first and last verse and then narrowed to
 * the verses it names, so a proximity hit never drags in the verses between its matches.
 */
export async function fetchResultVerses(
  results: CopyableResult[],
  fallbackModule: string,
): Promise<{ verses: CachedVerse[]; module: string }> {
  const module = results[0]?.module || fallbackModule;
  const wanted = new Set<number>();
  for (const result of results) {
    for (const id of result.verseIds?.length ? result.verseIds : [result.verseId]) wanted.add(id);
  }
  if (wanted.size === 0 || !module) return { verses: [], module };
  const ids = [...wanted];
  const fetched = await getVersesCached(module, Math.min(...ids), Math.max(...ids));
  return { verses: fetched.filter(v => wanted.has(v.verse_id)), module };
}

/** The clipboard pair for these verses in the format the copy dialog last used. */
export function buildCopyPayload(
  verses: CachedVerse[],
  translation: string,
  labels: PassageMarkupLabels,
): { text: string; html?: string } {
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
  if (rich && formatId !== 'template') {
    const body = isPassageMarkupFormat(formatId)
      ? passageMarkupToHtml(renderPassageMarkup(verses, ctx, formatId, options, labels))
      : output.split('\n').join('<br>\n');
    html = `<div style="font-family: serif; font-size: 14px; line-height: 1.6;">${body}</div>`;
  }
  return { text, html };
}

/** Fetch, format and copy. Resolves false when there was nothing to copy or the clipboard refused. */
export async function copySearchResults(
  results: CopyableResult[],
  fallbackModule: string,
  labels: PassageMarkupLabels,
): Promise<boolean> {
  const { verses, module } = await fetchResultVerses(results, fallbackModule);
  if (verses.length === 0) return false;
  const { text, html } = buildCopyPayload(verses, module, labels);
  return copyToClipboard(text, html);
}

