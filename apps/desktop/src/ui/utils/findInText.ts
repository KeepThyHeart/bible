/**
 * Find-in-page over the text on screen.
 *
 * Searches the DOM of every visible reading pane rather than any pane's data, so a match is always
 * the text the reader sees: two Bible panes in different translations, a parallel view and a
 * commentary are all searched the same way, and phrases match across the per-word spans.
 */

/**
 * The scrolling text area of each pane. Toolbars and tab strips sit outside these. A pane without a
 * `pane-content-*` class of its own marks its text area with `data-find-root`.
 */
export const FIND_ROOT_SELECTOR = [
  '.pane-content-bible',
  '.pane-content-commentary',
  '.pane-content-book',
  '.pane-content-dictionary',
  '.pane-content-study',
  '[data-find-root]',
].join(', ');

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'SVG', 'NOSCRIPT']);

function isDisplayed(el: Element): boolean {
  // jsdom has no checkVisibility.
  return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true });
}

/** The visible reading panes, outermost only (a Study pane nests commentary text), in document order. */
export function getFindRoots(doc: Document = document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>(FIND_ROOT_SELECTOR)).filter(
    (el) => !el.parentElement?.closest(FIND_ROOT_SELECTOR) && isDisplayed(el),
  );
}

/** One character as compared: typographic quotes match typed ones, and case folds unless asked not to. */
function foldChar(ch: string, caseSensitive: boolean): string {
  if (/\s/.test(ch)) return ' ';
  if (ch === '\u2018' || ch === '\u2019') return "'";
  if (ch === '\u201c' || ch === '\u201d') return '"';
  if (ch === '\u00ad') return '';
  return caseSensitive ? ch : ch.toLowerCase();
}

export function foldQuery(query: string, caseSensitive: boolean): string {
  let out = '';
  for (const ch of query) {
    const folded = foldChar(ch, caseSensitive);
    if (folded === ' ' && out.endsWith(' ')) continue;
    out += folded;
  }
  return out;
}

/** Every match of `query` in `root`, in reading order. A match never crosses from one block to another. */
export function findRanges(root: HTMLElement, query: string, caseSensitive: boolean): Range[] {
  const needle = foldQuery(query, caseSensitive);
  if (!needle.trim()) return [];

  const ranges: Range[] = [];
  const doc = root.ownerDocument;
  const view = doc.defaultView!;

  // The current block's folded text; position i of `text` came from nodes[i] at offsets[i]..ends[i].
  let text = '';
  let nodes: Text[] = [];
  let offsets: number[] = [];
  let ends: number[] = [];

  const flush = () => {
    let at = text.indexOf(needle);
    while (at !== -1) {
      const last = at + needle.length - 1;
      const range = doc.createRange();
      range.setStart(nodes[at], offsets[at]);
      range.setEnd(nodes[last], ends[last]);
      ranges.push(range);
      at = text.indexOf(needle, at + needle.length);
    }
    text = '';
    nodes = [];
    offsets = [];
    ends = [];
  };

  const addText = (node: Text) => {
    let offset = 0;
    for (const ch of node.data) {
      const end = offset + ch.length;
      const folded = foldChar(ch, caseSensitive);
      // Runs of whitespace render as one space.
      if (!(folded === ' ' && text.endsWith(' '))) {
        // Folding can lengthen a character; every resulting unit maps back to the original.
        for (let i = 0; i < folded.length; i++) {
          nodes.push(node);
          offsets.push(offset);
          ends.push(end);
        }
        text += folded;
      }
      offset = end;
    }
  };

  const visit = (parent: Element) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === Node.TEXT_NODE) {
        addText(child as Text);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      if (el.tagName === 'BR') {
        flush();
        continue;
      }
      if (SKIPPED_TAGS.has(el.tagName.toUpperCase())) continue;
      if (el.getAttribute('aria-hidden') === 'true' || el.classList.contains('sr-only')) continue;
      const { display, visibility } = view.getComputedStyle(el);
      if (display === 'none' || visibility === 'hidden') continue;
      const isInline = display.startsWith('inline') || display === 'contents' || display.startsWith('ruby');
      if (!isInline) flush();
      visit(el);
      if (!isInline) flush();
    }
  };

  visit(root);
  flush();
  return ranges;
}

/** Room left at the pane's top edge for sticky headers (Parallel view's column titles). */
const EDGE_MARGIN = 64;

function scrollerOf(range: Range): HTMLElement | null {
  let el = range.startContainer.parentElement;
  while (el) {
    if (el.scrollHeight > el.clientHeight) {
      const { overflowY } = getComputedStyle(el);
      if (overflowY === 'auto' || overflowY === 'scroll') return el;
    }
    el = el.parentElement;
  }
  return null;
}

/** Bring a match into view, leaving the pane alone when the match can already be seen. */
export function scrollToRange(range: Range): void {
  const scroller = scrollerOf(range);
  if (!scroller) return;
  const rect = range.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  if (rect.top >= box.top + EDGE_MARGIN && rect.bottom <= box.bottom) return;
  scroller.scrollTop += rect.top - box.top - scroller.clientHeight / 2;
}

/**
 * Where a new search starts: in the pane last used, at the first match not scrolled past; then that
 * pane's first match; then the first match anywhere.
 */
export function initialMatchIndex(ranges: Range[], roots: HTMLElement[]): number {
  const active = roots.find((root) => root.closest('.dv-active-group'));
  if (!active) return 0;
  const top = active.getBoundingClientRect().top;
  let firstInActive = -1;
  for (let i = 0; i < ranges.length; i++) {
    if (!active.contains(ranges[i].startContainer)) {
      if (firstInActive !== -1) break;
      continue;
    }
    if (firstInActive === -1) firstInActive = i;
    if (ranges[i].getBoundingClientRect().top >= top) return i;
  }
  return Math.max(firstInActive, 0);
}

const MATCH = 'find-match';
const CURRENT = 'find-match-current';

/** Paint the matches (`::highlight()` rules in highlights.css). Touches no element, so React never sees it. */
export function paintMatches(ranges: Range[], currentIndex: number): void {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
  if (ranges.length === 0) {
    CSS.highlights.delete(MATCH);
    CSS.highlights.delete(CURRENT);
    return;
  }
  CSS.highlights.set(MATCH, new Highlight(...ranges.filter((_, i) => i !== currentIndex)));
  const current = new Highlight(ranges[currentIndex]);
  current.priority = 1;
  CSS.highlights.set(CURRENT, current);
}
