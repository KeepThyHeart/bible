/**
 * Pure verse-text formatting: raw module text plus word-range metadata in,
 * display-ready HTML out.
 *
 * Deliberately free of the `BibleVerse` model (and so of the Data layer): the
 * browser barrel exports this file, which lets the web client's offline
 * (OPFS/wa-sqlite) read path render verses with the very same code the server
 * uses, instead of a hand-maintained copy that can drift. `VerseFormatter.ts`
 * is the thin `BibleVerse` adapter over it.
 */

import { parseVerseFormatting } from '../Data/Text/VerseFormatting';

export interface FormattedVerse {
  textHtml: string;
  isParagraphStart: boolean;
  sectionHeading?: string;
}

/** A word range, 0-based and inclusive, into the tag-free word sequence. */
export interface VerseWordRange {
  start: number;
  end: number;
}

/**
 * The `formatting_data` payload as stored in module databases. Both spellings
 * are accepted because rows in the wild carry either (the desktop/server side
 * projects camelCase, the web offline worker reads raw snake_case columns).
 */
export interface VerseFormattingData {
  paragraphStart?: boolean;
  paragraph_start?: boolean;
  wordsOfChrist?: VerseWordRange[];
  words_of_christ?: VerseWordRange[];
  /** Tetragrammaton word ranges (module format v2 `divine_name` span). */
  divineName?: VerseWordRange[];
  divine_name?: VerseWordRange[];
  /**
   * Translator-supplied words (module format v2 `supplied` span), printed in
   * italics. No snake_case spelling: legacy `added_words` offsets have an
   * inconsistent base (see `BibleVerse`), so they would italicize wrong words.
   */
  addedWords?: VerseWordRange[];
  sectionHeading?: string;
  section_heading?: string;
  footnotes?: Array<{ position: number; marker: string; text: string }>;
}

/**
 * Regex to strip OSIS/SWORD XML tags that browsers render as unknown elements.
 * These tags come from SWORD-format module conversions and have no meaning in HTML.
 *
 * NOTE: `divineName` is included here (and left here) because stripOsisTags()
 * is used in plain-text-only contexts (e.g. the interlinear original-word field,
 * section headings) where no styled span is wanted - just clean text. It's safe
 * to keep `divineName` in this alternation even for formatVerseText() below,
 * because DIVINE_NAME_PATTERN always runs first and converts every well-formed
 * `<divineName>...</divineName>` pair into a `<span>`, leaving no bare
 * `<divineName>` tags for this pattern to match by the time it runs.
 *
 * `w` is the OSIS word tag - the most common tag in a SWORD module, since it
 * is what carries Strong's numbers and lemmas (`<w savlm="strong:G3588 ..."/>`).
 * It was missing from this alternation, so stripOsisTags() was a no-op on the
 * interlinear original-word and gloss fields and the raw markup rendered as
 * literal text in the reader. Nothing downstream reads `<w>` back out of
 * formatted text - Strong's data reaches the UI through interlinear_word
 * columns, not by re-parsing markup - so stripping it here is safe, and the
 * trailing `(\s[^>]*)?` already covers the self-closing `.../>` form.
 */
const OSIS_TAG_PATTERN = /<\/?(divineName|transChange|catchWord|rdg|seg|hi|foreign|inscription|mentioned|name|note|title|q|w)(\s[^>]*)?>/g;

/**
 * Regex to match `<divineName>...</divineName>` (OSIS tag wrapping the
 * Tetragrammaton, conventionally rendered "LORD"/"GOD"), capturing the inner
 * text so it can be re-wrapped in a styled `<span>` instead of being stripped
 * to bare text. Handles attributes on the opening tag (e.g. a `type="..."`
 * variant some SWORD sources use) and nested markup inside the content, since
 * `[\s\S]*?` doesn't stop at inner tag boundaries - any nested OSIS tags are
 * cleaned up afterward by the generic OSIS_TAG_PATTERN strip.
 */
const DIVINE_NAME_PATTERN = /<divineName(?:\s[^>]*)?>([\s\S]*?)<\/divineName>/g;

/**
 * Control-character placeholders standing in for the divine-name span's open/close
 * tags while Words of Christ processing runs (see formatVerseText). They are not
 * expected to occur in real Bible text, and - critically - they don't look like
 * `<...>` markup, so the WoC word-splitting step's blanket tag strip
 * (`text.replace(/<[^>]*>/g, ' ')`) passes them through untouched instead of
 * silently discarding the divine-name styling. They're swapped for the real
 * `<span>`/`</span>` tags as the very last step before returning.
 */
const DIVINE_NAME_OPEN_MARKER = String.fromCharCode(1);
const DIVINE_NAME_CLOSE_MARKER = String.fromCharCode(2);

/**
 * Normalize a divine-name word to initial-capital form ("LORD"/"lord" -> "Lord").
 *
 * The casing convention is applied here rather than in CSS because
 * `::first-letter` only matches block containers - on an inline `<span>` it is
 * silently ignored, so the usual `text-transform: lowercase` +
 * `::first-letter { text-transform: uppercase }` trick renders as uniform small
 * capitals with no full-height initial. Normalizing here lets the stylesheet be
 * a bare `font-variant-caps: small-caps`, which renders the capital at full
 * height and the rest as small capitals - and it makes the result identical
 * whether the source module wrote "Lord" (CrossWire KJV, casing left to the
 * renderer) or "LORD" (modules that bake the convention into the text).
 *
 * Leading punctuation is skipped so quoted or parenthesized occurrences still
 * capitalize the first *letter*, not the quote mark.
 */
function toDivineNameCase(word: string): string {
  const lower = word.toLowerCase();
  const firstLetter = lower.search(/[a-z]/);
  if (firstLetter === -1) return lower;
  return lower.slice(0, firstLetter) + lower[firstLetter].toUpperCase() + lower.slice(firstLetter + 1);
}

/**
 * Formats raw verse text into display-ready HTML.
 *
 * Handles four concerns:
 * 1. Tag cleanup - strips legacy <font> tags and OSIS/SWORD XML tags
 * 2. Paragraph detection - checks both the pilcrow character (¶) and formattingData
 * 3. Words of Christ - wraps red-letter ranges in <span class="christ-words">
 * 4. Supplied words - wraps translator-supplied ranges in <span class="supplied"> (italics)
 *
 * The word-offset system for Words of Christ works by stripping all HTML,
 * splitting into words, then rebuilding with span boundaries at the
 * positions specified in formattingData.wordsOfChrist.
 *
 * @param sectionHeading Overrides the heading read from `fd`. `formatVerseText`
 *   passes `BibleVerse.getSectionHeading()` here because a verse's structured
 *   `formatting.block.heading` takes precedence over the legacy payload.
 */
export function formatVerseFields(
  text: string,
  fd: VerseFormattingData | undefined,
  sectionHeading?: string,
): FormattedVerse {
  let isParagraphStart = false;

  // Strip legacy HTML formatting tags (from older module conversions)
  text = text.replace(/<font[^>]*>/g, '');
  text = text.replace(/<\/font>/g, '');

  // Convert <divineName> into placeholder markers (not real <span> tags yet) BEFORE
  // the generic OSIS strip below, so the small-caps CSS treatment (see .divine-name
  // in the theme stylesheets) survives instead of being reduced to bare text.
  // Real tags aren't used here because the Words of Christ block further down
  // does a blanket `<[^>]*>` strip while splitting text into words, which would
  // silently swallow an actual <span> before it could reach the output. The
  // markers aren't tag-shaped, so they ride along with their word through that
  // step untouched, and get swapped for real <span>/</span> tags at the very end.
  text = text.replace(DIVINE_NAME_PATTERN, `${DIVINE_NAME_OPEN_MARKER}$1${DIVINE_NAME_CLOSE_MARKER}`);

  // Strip OSIS/SWORD XML tags that have no HTML rendering equivalent
  text = text.replace(OSIS_TAG_PATTERN, '');

  // Detect paragraph boundaries from pilcrow character
  if (text.includes('\u00B6')) {
    text = text.replace(/\u00B6/g, '');
    isParagraphStart = true;
  }

  // Detect paragraph boundaries from formatting metadata (handles both camelCase and snake_case)
  if (fd?.paragraphStart || fd?.paragraph_start) {
    isParagraphStart = true;
  }

  // Apply the word-indexed spans: Words of Christ (red-letter editions),
  // supplied words (italics) and the divine name (small caps). All address words by index into the tag-free word
  // sequence, so they share one rebuild pass - separate passes would break the
  // later ones' indices, since the first pass inserts <span> markup.
  const woc = fd?.wordsOfChrist || fd?.words_of_christ;
  const divine = fd?.divineName || fd?.divine_name;
  const supplied = fd?.addedWords;

  if ((woc && woc.length > 0) || (divine && divine.length > 0) || (supplied && supplied.length > 0)) {
    const strippedText = text.replace(/<[^>]*>/g, ' ');
    const words = strippedText.split(/\s+/).filter(w => w.length > 0);

    const mark = (ranges: Array<{ start: number; end: number }> | undefined): boolean[] => {
      const flags: boolean[] = new Array(words.length).fill(false);
      for (const range of ranges ?? []) {
        for (let i = range.start; i <= range.end && i < words.length; i++) {
          if (i >= 0) flags[i] = true;
        }
      }
      return flags;
    };

    // Outermost first. Overlapping ranges (Jesus quoting an OT passage that
    // contains the Tetragrammaton, a supplied word inside red letters) still nest
    // legally: when a layer's boundary moves, every span inside it is closed and
    // reopened around that boundary rather than left to straddle it.
    const layers = [
      { className: 'christ-words', words: mark(woc) },
      { className: 'supplied', words: mark(supplied) },
      { className: 'divine-name', words: mark(divine) },
    ];
    const isDivineWord = layers[2].words;

    const parts: string[] = [];
    /** Indices into `layers` of the open spans, outermost first. */
    let open: number[] = [];

    // Order within each iteration is close -> separator -> open, so the space
    // between two words always lands *outside* the spans. Emitting the
    // separator right after its word instead would trap it inside a span that
    // closes on the next word, giving `Lord </span>` - a trailing space inside
    // small-caps or red-letter styling, which is visible.
    for (let i = 0; i < words.length; i++) {
      const wanted = layers.map((_, l) => l).filter(l => layers[l].words[i]);
      let keep = 0;
      while (keep < open.length && open[keep] === wanted[keep]) keep++;

      for (let n = open.length; n > keep; n--) parts.push('</span>');
      if (i > 0) parts.push(' ');
      for (const l of wanted.slice(keep)) parts.push(`<span class="${layers[l].className}">`);
      open = wanted;

      parts.push(isDivineWord[i] ? toDivineNameCase(words[i]) : words[i]);
    }

    for (let n = open.length; n > 0; n--) parts.push('</span>');
    text = parts.join('');

    // Collapse spaces before trailing punctuation. The strip-tags-with-space
    // approach above can isolate punctuation tokens from their preceding word
    // (e.g. `them<note>x</note>.` -> `them   .` -> words `them`, `.`), which
    // produces ` .` after rejoining and lets the period wrap to its own line.
    text = text.replace(/(<\/span>|\w)\s+([.,;:?!])/g, '$1$2');
  }

  // Swap the divine-name placeholder markers for real <span> tags now that Words
  // of Christ processing (which strips actual <...> HTML tags but leaves these
  // non-tag markers alone) has had a chance to run. A plain split() is safe here
  // since the markers are single characters, not regex metacharacters.
  // Casing is normalized here rather than at the DIVINE_NAME_PATTERN replace
  // above because the captured content may still hold nested OSIS tags at that
  // point; by now the generic strip has removed them, so only real words remain.
  if (text.includes(DIVINE_NAME_OPEN_MARKER)) {
    const markedSpan = new RegExp(`${DIVINE_NAME_OPEN_MARKER}([^${DIVINE_NAME_CLOSE_MARKER}]*)${DIVINE_NAME_CLOSE_MARKER}`, 'g');
    text = text.replace(markedSpan, (_match, inner: string) => {
      const cased = inner.split(/(\s+)/).map(part => (/\s/.test(part) ? part : toDivineNameCase(part))).join('');
      return `<span class="divine-name">${cased}</span>`;
    });
  }

  // Extract section heading if present, stripping any residual XML/HTML tags
  const rawHeading = sectionHeading ?? fd?.sectionHeading ?? fd?.section_heading;
  const heading = rawHeading ? rawHeading.replace(/<[^>]*>/g, '').trim() || undefined : undefined;

  return { textHtml: text, isParagraphStart, sectionHeading: heading };
}

/**
 * Strip OSIS/SWORD XML tags from text. Useful when only tag cleanup is needed
 * without the full formatting pipeline (e.g., for search result snippets).
 */
export function stripOsisTags(text: string): string {
  return text.replace(OSIS_TAG_PATTERN, '');
}

/** Han, kana, hangul: scripts written without spaces between words. */
const CJK_CHAR = /[\u2E80-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF\u{20000}-\u{2FFFF}]/u;

/**
 * Apply search term highlighting to HTML text.
 * Wraps matched terms in <strong><u> tags, using word boundaries
 * to avoid partial-word matches.
 */
export function highlightSearchTerms(html: string, terms: string[]): string {
  if (!terms || terms.length === 0) return html;

  let result = html;
  const unique = Array.from(new Set(terms));

  for (const term of unique) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Unicode-aware boundaries: JS `\\b` only knows ASCII word characters, so it never matched
    // Cyrillic, accented Latin (amó) or CJK. Chinese/Japanese/Korean words have no spaces to
    // bound them, so a CJK term is matched wherever it occurs.
    const regex = CJK_CHAR.test(term)
      ? new RegExp(`(${escaped})`, 'giu')
      : new RegExp(`(?<![\\p{L}\\p{N}_])(${escaped})(?![\\p{L}\\p{N}_])`, 'giu');
    result = result.replace(regex, '<strong><u>$1</u></strong>');
  }

  return result;
}

/** True when the formatting data carries any Words of Christ ranges. */
export function hasWordsOfChrist(fd: VerseFormattingData | undefined): boolean {
  const woc = fd?.wordsOfChrist || fd?.words_of_christ;
  return (woc?.length ?? 0) > 0;
}

/** The footnotes in the formatting data, or an empty list. */
export function getFootnotes(
  fd: VerseFormattingData | undefined,
): Array<{ position: number; marker: string; text: string }> {
  return fd?.footnotes ?? [];
}

/**
 * Turn a module row's stored formatting JSON into the {@link VerseFormattingData}
 * that {@link formatVerseFields} reads.
 *
 * Module schema v2 stores `bible_verse.formatting` as a structured payload -
 * `{"v":1,"block":{...},"spans":[{"type":"words_of_christ",...}]}` - not the
 * legacy flat `formatting_data` keys. The server reaches the legacy shape via
 * `BibleVerse` (which projects `formatting` down), but a caller holding only the
 * raw column (the web client's offline wa-sqlite worker) used to pass the parsed
 * v2 JSON straight in. None of its keys matched, so every span was silently
 * dropped: no red letters, no divine-name small caps, no paragraph starts or
 * headings - the verse rendered as bare text. This performs the same projection
 * `BibleVerse` does; a payload already in the legacy shape is returned as is.
 */
export function parseStoredVerseFormatting(raw: string | null | undefined): VerseFormattingData | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const obj = parsed as Record<string, unknown>;
  const isStructured = 'v' in obj || Array.isArray(obj['spans']) || (typeof obj['block'] === 'object' && obj['block'] !== null);
  if (!isStructured) return obj as VerseFormattingData;

  const formatting = parseVerseFormatting(raw);
  const fd: VerseFormattingData = {};
  const block = formatting.block;
  if (block?.paragraph_start !== undefined) fd.paragraphStart = block.paragraph_start;
  if (block?.heading !== undefined) fd.sectionHeading = block.heading;
  const ranges = (type: string): VerseWordRange[] =>
    (formatting.spans ?? []).filter(s => s.type === type).map(s => ({ start: s.start, end: s.end }));
  const woc = ranges('words_of_christ');
  const divine = ranges('divine_name');
  if (woc.length > 0) fd.wordsOfChrist = woc;
  if (divine.length > 0) fd.divineName = divine;
  const supplied = ranges('supplied');
  if (supplied.length > 0) fd.addedWords = supplied;
  // Footnotes have no structured representation; keep any a payload carries.
  if (Array.isArray(obj['footnotes'])) fd.footnotes = obj['footnotes'] as VerseFormattingData['footnotes'];
  return Object.keys(fd).length > 0 ? fd : undefined;
}
