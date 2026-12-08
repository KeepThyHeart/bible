import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent as rtlFireEvent, act, waitFor } from '@testing-library/preact';

const fireEvent = rtlFireEvent as unknown as { click(el: Element, init?: Record<string, unknown>): void; input(el: Element, init: Record<string, unknown>): void };

const h = vi.hoisted(() => ({
  show: vi.fn(), showItem: vi.fn(), addItem: vi.fn(), pinItem: vi.fn(), pinRange: vi.fn(), unlinkItem: vi.fn(), itemById: vi.fn(),
}));

// The @bible/ui barrel pulls in the whole kit (and core); the dialog only needs these two components.
vi.mock('@bible/ui', async () => ({
  ...(await import('../../../../../../../../packages/ui/src/components/Dialog')),
  ...(await import('../../../../../../../../packages/ui/src/components/Tabs')),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: { defaultValue?: string }) => (o && typeof o === 'object' && o.defaultValue) || key }),
}));
vi.mock('../../../../../hooks/useStore', () => ({ useStore: (_s: unknown, sel: () => unknown) => sel() }));
vi.mock('../../../../../stores/moduleStore', () => ({
  moduleStore: { getBibleModules: () => [{ abbreviation: 'KJV' }], getBookName: (n: number) => (n === 43 ? 'John' : `Book${n}`) },
}));
vi.mock('../../../../../stores/settingsStore', () => ({ settingsStore: { getDefaultBible: () => 'KJV' } }));
vi.mock('../../../../../utils/apiUrl', () => ({ API_BASE: '' }));
vi.mock('../../presenterSink', () => ({ presenterShow: h.show }));
vi.mock('../../notes/notesStore', () => ({
  notesStore: {
    addItem: h.addItem, pinItem: h.pinItem, pinRange: h.pinRange, unlinkItem: h.unlinkItem, itemById: h.itemById, showItem: h.showItem, module: 'KJV',
    labelFor: (item: { kind: string; text?: string }) => (item.kind === 'quote' ? `Quote: ${item.text}` : 'x'),
    hymnById: () => undefined,
  },
}));
vi.mock('../../../lib/command/commandContext', () => ({
  buildCommandContext: () => ({
    resolveBook: (n: string) => (n.toLowerCase() === 'john' ? 43 : null),
    resolveModule: (n: string) => (n.toLowerCase() === 'kjv' ? 'KJV' : null),
    bookName: (b: number) => (b === 43 ? 'John' : `Book${b}`),
    bookNames: () => [],
    formatRef: (b: number, c: number, v?: number) => `${b === 43 ? 'John' : `Book${b}`} ${c}${v !== undefined ? `:${v}` : ''}`,
    defaultModule: 'KJV',
  }),
}));

import { ItemDialog } from '../ItemDialog';

const verses = Array.from({ length: 8 }, (_, i) => ({ verse_id: 43003010 + i, verse: 10 + i, text_html: `Verse text ${10 + i}.` }));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/api/bible/')) return { ok: true, json: async () => ({ verses }) };
    return { ok: true, json: async () => ({ hymns: [] }) };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const btn = (name: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === name) as HTMLButtonElement | undefined;

describe('ItemDialog', () => {
  it('shows "Add to plan" as primary and "Display now" as secondary for the plan', async () => {
    render(<ItemDialog target={{ mode: 'new', destination: 'plan', kind: 'quote' }} onClose={() => {}} />);
    expect(btn('Add to plan')!.className).toContain('kth-btn--primary');
    expect(btn('Display now')!.className).not.toContain('kth-btn--primary');
  });

  it('swaps them for the Control tab destination', async () => {
    render(<ItemDialog target={{ mode: 'new', destination: 'display', kind: 'quote' }} onClose={() => {}} />);
    expect(btn('Display now')!.className).toContain('kth-btn--primary');
    expect(btn('Add to plan')!.className).not.toContain('kth-btn--primary');
  });

  it('adds a typed quote to the plan and closes', async () => {
    const onClose = vi.fn();
    render(<ItemDialog target={{ mode: 'new', destination: 'plan', kind: 'quote' }} onClose={onClose} />);
    const ta = document.querySelector('textarea')!;
    await act(async () => { fireEvent.input(ta, { target: { value: 'Be still' } }); });
    await act(async () => { fireEvent.click(btn('Add to plan')!); });
    expect(h.addItem).toHaveBeenCalledWith({ kind: 'quote', text: 'Be still' }, 'Quote: Be still');
    expect(onClose).toHaveBeenCalled();
  });

  it('passage: a typed range is displayed at its first verse', async () => {
    render(<ItemDialog target={{ mode: 'new', destination: 'display', kind: 'passage', query: 'John 3:12-14' }} onClose={() => {}} />);
    await waitFor(() => expect(document.querySelectorAll('.pz-item-dialog__verse-btn').length).toBeGreaterThan(0));
    await act(async () => { fireEvent.click(btn('Display now')!); });
    expect(h.show).toHaveBeenCalledWith({ kind: 'passage', module: 'KJV', book: 43, chapter: 3, verseStart: 12, verseEnd: 14 }, 12);
  });

  it('passage: Shift+click extends the range', async () => {
    render(<ItemDialog target={{ mode: 'new', destination: 'plan', kind: 'passage', query: 'John 3:12' }} onClose={() => {}} />);
    await waitFor(() => expect(document.querySelectorAll('.pz-item-dialog__verse-btn').length).toBeGreaterThan(0));
    const v15 = Array.from(document.querySelectorAll('.pz-item-dialog__verse-btn')).find((b) => b.textContent?.includes('Verse text 14'))!;
    await act(async () => { fireEvent.click(v15, { shiftKey: true }); });
    await act(async () => { fireEvent.click(btn('Add to plan')!); });
    expect(h.addItem).toHaveBeenCalledWith(
      { kind: 'passage', module: 'KJV', book: 43, chapter: 3, verseStart: 12, verseEnd: 14 }, 'John 3:12-14');
  });

  it('edit mode: Save pins the item and offers unlink', async () => {
    h.itemById.mockReturnValue({ id: 'n1', kind: 'quote', label: 'q', status: 'ok', item: { kind: 'quote', text: 'Old' } });
    render(<ItemDialog target={{ mode: 'edit', itemId: 'n1' }} onClose={() => {}} />);
    expect(btn('Save')!.className).toContain('kth-btn--primary');
    const ta = document.querySelector('textarea') as HTMLTextAreaElement;
    expect(ta.value).toBe('Old');
    await act(async () => { fireEvent.input(ta, { target: { value: 'New' } }); });
    await act(async () => { fireEvent.click(btn('Save')!); });
    expect(h.pinItem).toHaveBeenCalledWith('n1', { kind: 'quote', text: 'New' });
    await act(async () => { fireEvent.click(btn('Not a reference')!); });
    expect(h.unlinkItem).toHaveBeenCalledWith('n1');
  });

  it('edit mode: Save and display saves first, then shows through the notes (green marker)', async () => {
    h.itemById.mockReturnValue({ id: 'n1', kind: 'quote', label: 'q', status: 'ok', item: { kind: 'quote', text: 'Old' } });
    const order: string[] = [];
    h.pinItem.mockImplementation(() => { order.push('pin'); });
    h.showItem.mockImplementation(() => { order.push('show'); });
    render(<ItemDialog target={{ mode: 'edit', itemId: 'n1' }} onClose={() => {}} />);
    expect(btn('Display now')).toBeUndefined();
    const ta = document.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => { fireEvent.input(ta, { target: { value: 'New' } }); });
    await act(async () => { fireEvent.click(btn('Save and display')!); });
    expect(h.pinItem).toHaveBeenCalledWith('n1', { kind: 'quote', text: 'New' });
    expect(h.showItem).toHaveBeenCalledWith({ kind: 'quote', text: 'New' }, 'n1', 0);
    expect(order).toEqual(['pin', 'show']);
    expect(h.show).not.toHaveBeenCalled();
    expect(document.querySelector('[role="tabpanel"]')).toBeNull();
  });

  it('selection mode pins the range', async () => {
    render(<ItemDialog target={{ mode: 'selection', from: 3, to: 9, query: 'Rest', kind: 'quote' }} onClose={() => {}} />);
    await act(async () => { fireEvent.click(btn('Save')!); });
    expect(h.pinRange).toHaveBeenCalledWith(3, 9, { kind: 'quote', text: 'Rest' });
  });
});
