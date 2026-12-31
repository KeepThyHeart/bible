import { afterEach, describe, expect, it } from 'vitest';
import { findRanges, getFindRoots, initialMatchIndex } from './findInText';

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
}
const found = (root: HTMLElement, query: string, caseSensitive = false) =>
  findRanges(root, query, caseSensitive).map((r) => r.toString());

describe('findInText', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('marks only the matched letters, not the whole word', () => {
    expect(found(mount('<div>beloved</div>'), 'love')).toEqual(['love']);
  });

  it('matches a phrase across word spans', () => {
    const root = mount('<div><span class="word">For</span> <span class="word">God</span> <span class="word">so</span></div>');
    expect(found(root, 'god so')).toEqual(['God so']);
  });

  it('does not match across blocks', () => {
    expect(found(mount('<div><p>the end</p><p>of it</p></div>'), 'end of')).toEqual([]);
    expect(found(mount('<div>end<br>of</div>'), 'endof')).toEqual([]);
  });

  it('honours match case', () => {
    const root = mount('<div>Lord lord LORD</div>');
    expect(found(root, 'lord')).toHaveLength(3);
    expect(found(root, 'LORD', true)).toEqual(['LORD']);
  });

  it('matches typographic quotes and collapsed whitespace', () => {
    expect(found(mount('<div>the LORD\u2019s\n   house</div>'), "lord's house")).toHaveLength(1);
  });

  it('keeps positions right after a character whose lower case is longer', () => {
    expect(found(mount('<div>\u0130\u0130 grace</div>'), 'grace')).toEqual(['grace']);
  });

  it('skips text the reader cannot see', () => {
    const root = mount('<div><span aria-hidden="true">God</span><span class="sr-only">God</span><span style="display:none">God</span></div>');
    expect(found(root, 'god')).toEqual([]);
  });

  it('finds nothing for an empty or blank query', () => {
    const root = mount('<div>a b</div>');
    expect(found(root, '')).toEqual([]);
    expect(found(root, ' ')).toEqual([]);
  });

  it('searches every reading pane, each by its own text, and counts nested ones once', () => {
    document.body.innerHTML = `
      <div class="pane-content-bible">God so loved</div>
      <div class="pane-content-bible">so God loved</div>
      <div class="pane-content-study"><div class="pane-content-commentary">God is love</div></div>`;
    const roots = getFindRoots();
    expect(roots).toHaveLength(3);
    expect(roots.map((r) => findRanges(r, 'god', false)[0].startOffset)).toEqual([0, 3, 0]);
  });

  it('searches a pane marked with data-find-root, without counting Bible text inside it twice', () => {
    document.body.innerHTML = '<div data-find-root=""><div class="pane-content-bible">God</div><div>a note on God</div></div>';
    const roots = getFindRoots();
    expect(roots).toHaveLength(1);
    expect(findRanges(roots[0], 'god', false)).toHaveLength(2);
  });

  it('starts in the pane last used, past what is scrolled away', () => {
    document.body.innerHTML = `
      <div class="pane-content-bible">God</div>
      <div class="dv-active-group"><div class="pane-content-commentary">God God</div></div>`;
    const roots = getFindRoots();
    const ranges = roots.flatMap((r) => findRanges(r, 'god', false));
    // jsdom has no layout: the first match in the pane is above its top edge, the second is not.
    [0, -50, 10].forEach((top, i) => { ranges[i].getBoundingClientRect = () => ({ top }) as DOMRect; });
    expect(initialMatchIndex(ranges, roots)).toBe(2);
  });
});
