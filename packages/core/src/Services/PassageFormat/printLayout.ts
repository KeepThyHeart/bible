/**
 * How a printed passage looks: which layout, whether to leave a notes margin, and the page stylesheet.
 *
 * Pure and shared: the desktop print document and the web print iframe both build their CSS here, so
 * the two cannot drift. Storage stays with each app; {@link normalizePrintPreferences} is what makes a
 * stored blob safe to use.
 *
 * The default is numbered verses with no block-quote line or indent: a reader printing a passage
 * usually wants a page to read, not a quotation drawn for pasting into a document. The block-quote
 * layout stays an option.
 */

/** `numbered`: numbered verses, plain; `blockquote`: a quotation with a rule; `preview`: as the dialog shows it. */
export const PRINT_LAYOUTS = ['numbered', 'blockquote', 'preview'] as const;
export type PrintLayout = (typeof PRINT_LAYOUTS)[number];

export const PRINT_NOTES_MARGIN_MIN_CM = 3;
export const PRINT_NOTES_MARGIN_MAX_CM = 8;
export const PRINT_NOTES_MARGIN_STEP_CM = 0.5;

export interface PrintPreferences {
  layout: PrintLayout;
  /** Leave a blank column on the inline-end side for handwritten notes. */
  notesMargin: boolean;
  /** Width of that column in centimetres, within the min/max above. */
  notesMarginCm: number;
}

export const DEFAULT_PRINT_PREFERENCES: PrintPreferences = {
  layout: 'numbered',
  notesMargin: false,
  notesMarginCm: 5,
};

export function clampNotesMarginCm(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PRINT_PREFERENCES.notesMarginCm;
  const stepped = Math.round(value / PRINT_NOTES_MARGIN_STEP_CM) * PRINT_NOTES_MARGIN_STEP_CM;
  return Math.min(PRINT_NOTES_MARGIN_MAX_CM, Math.max(PRINT_NOTES_MARGIN_MIN_CM, stepped));
}

/** Each field falls back to its default on its own, so one bad value costs one setting. */
export function normalizePrintPreferences(raw: unknown): PrintPreferences {
  const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    layout: (PRINT_LAYOUTS as readonly unknown[]).includes(r.layout)
      ? (r.layout as PrintLayout)
      : DEFAULT_PRINT_PREFERENCES.layout,
    notesMargin: typeof r.notesMargin === 'boolean' ? r.notesMargin : DEFAULT_PRINT_PREFERENCES.notesMargin,
    notesMarginCm: typeof r.notesMarginCm === 'number'
      ? clampNotesMarginCm(r.notesMarginCm)
      : DEFAULT_PRINT_PREFERENCES.notesMarginCm,
  };
}

/** The passage format a layout renders, or `null` for "whatever the dialog is showing". */
export function printLayoutFormatId(layout: PrintLayout): string | null {
  if (layout === 'numbered') return 'blockquote-numbered';
  if (layout === 'blockquote') return 'blockquote';
  return null;
}

/**
 * The page stylesheet. Text is always black on white. Only the `blockquote` layout (and `preview`, which
 * may contain one) draws the quote line; otherwise a block quote is a plain indent-free paragraph block.
 * The notes margin narrows the text column (an inline-end padding) rather than shrinking the font, and
 * follows the writing direction, so in right-to-left text it is on the left.
 */
export function buildPrintStylesheet(prefs: PrintPreferences): string {
  const quoteLine = prefs.layout !== 'numbered';
  const margin = prefs.notesMargin ? clampNotesMarginCm(prefs.notesMarginCm) : 0;
  const body = margin > 0
    ? `body { font-family: Georgia, "Times New Roman", serif; font-size: 14pt; line-height: 1.6; max-width: none; margin: 0; padding: 0; padding-inline-end: ${margin}cm; box-sizing: border-box; color: #000; background: #fff; }`
    : 'body { font-family: Georgia, "Times New Roman", serif; font-size: 14pt; line-height: 1.6; max-width: 38em; margin: 2em auto; padding: 0 1em; color: #000; background: #fff; }';
  return [
    body,
    'h1 { font-size: 18pt; margin: 0 0 0.6em; }',
    'h2, h3, h4 { color: #000; }',
    quoteLine
      ? 'blockquote { border-inline-start: 2px solid #000; margin-inline: 0; padding-inline-start: 1em; }'
      : 'blockquote { border: 0; margin: 0 0 0.8em; padding: 0; }',
    '* { color: #000 !important; background: transparent !important; }',
    'sup { font-size: 0.7em; }',
    margin > 0
      ? `.notes-rule { position: fixed; top: 0; bottom: 0; inset-inline-end: ${margin}cm; width: 0; border-inline-start: 0.5pt solid #888; }`
      : '',
    '@page { margin: 2cm; }',
  ].filter(Boolean).join('\n      ');
}

/** The faint rule that marks the notes column; empty when there is no margin. */
export function printNotesRuleHtml(prefs: PrintPreferences): string {
  return prefs.notesMargin ? '<div class="notes-rule" aria-hidden="true"></div>' : '';
}
