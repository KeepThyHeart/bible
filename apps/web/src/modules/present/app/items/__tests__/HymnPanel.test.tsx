import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, fireEvent as rtlFireEvent, act, waitFor } from '@testing-library/preact';

const fireEvent = rtlFireEvent as unknown as { click(el: Element): void; input(el: Element, init: Record<string, unknown>): void };

const h = vi.hoisted(() => ({ show: vi.fn(), addItem: vi.fn() }));

// The @bible/ui barrel pulls in the whole kit (and core); the dialog only needs these two components.
vi.mock('@bible/ui', async () => ({
  ...(await import('../../../../../../../../packages/ui/src/components/Dialog')),
  ...(await import('../../../../../../../../packages/ui/src/components/Tabs')),
}));
vi.mock('../../../../../hooks/useStore', () => ({ useStore: (_s: unknown, sel: () => unknown) => sel() }));
vi.mock('../../../../../stores/moduleStore', () => ({ moduleStore: { getBibleModules: () => [], getBookName: () => '' } }));
vi.mock('../../../../../stores/settingsStore', () => ({ settingsStore: { getDefaultBible: () => 'KJV' } }));
vi.mock('../../../lib/command/commandContext', () => ({ buildCommandContext: () => ({ resolveBook: () => null, resolveModule: () => null, bookName: () => '', bookNames: () => [], formatRef: () => '' }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, o?: { defaultValue?: string }) => (o && typeof o === 'object' && o.defaultValue) || key }),
}));
vi.mock('../../../../../utils/apiUrl', () => ({ API_BASE: '' }));
vi.mock('../../presenterSink', () => ({ presenterShow: h.show }));
vi.mock('../../notes/notesStore', () => ({
  notesStore: { addItem: h.addItem, pinItem: vi.fn(), pinRange: vi.fn(), unlinkItem: vi.fn(), itemById: vi.fn(), showItem: vi.fn(), module: 'KJV', labelFor: () => '' },
}));

import { ItemDialog } from '../ItemDialog';

const summary = {
  id: 'amazing-grace', title: 'Amazing Grace', firstLine: 'Amazing grace, how sweet the sound',
  hymnals: [{ hymnal: 'TH', number: '460' }], verseCount: 4, hasRefrain: true,
};
const slide = (token: string, label: string, line: string) => ({ token, kind: token === 'R' ? 'refrain' : 'verse', label, lines: [line], startsSection: true });
const detail = {
  ...summary, attribution: '', verseOrder: ['1', 'R', '2', 'R', '3', 'R', '4', 'R'],
  slides: [slide('1', 'Verse 1', 'Amazing grace one'), slide('R', 'Refrain', 'Refrain line'), slide('2', 'Verse 2', 'Twas grace two'),
    slide('R', 'Refrain', 'Refrain line'), slide('3', 'Verse 3', 'Through many three'), slide('4', 'Verse 4', 'When we four')],
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/hymns?')) return { ok: true, json: async () => ({ hymns: [summary], total: 1 }) };
    if (url.startsWith('/api/hymns/amazing-grace')) return { ok: true, json: async () => detail };
    return { ok: false, json: async () => ({}) };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const btn = (name: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === name) as HTMLButtonElement;

async function pickHymn() {
  await waitFor(() => expect(document.querySelector('.pz-item-dialog__hymn-row')).not.toBeNull());
  await act(async () => { fireEvent.click(document.querySelector('.pz-item-dialog__hymn-row')!); });
  await waitFor(() => expect(document.querySelectorAll('.pz-item-dialog__verse input[type="checkbox"]').length).toBe(4));
}

describe('HymnPanel', () => {
  it('search, pick, uncheck a verse, Add to plan with the right order', async () => {
    const onClose = vi.fn();
    render(<ItemDialog target={{ mode: 'new', destination: 'plan', kind: 'hymn', query: 'amazing' }} onClose={onClose} />);
    await pickHymn();
    const boxes = document.querySelectorAll<HTMLInputElement>('.pz-item-dialog__verse input[type="checkbox"]');
    await act(async () => { fireEvent.click(boxes[2]); }); // verse 3 off
    // The refrain defaults on (the hymn has one), so un-ticking a verse keeps it.
    expect(document.querySelector('.pz-item-dialog__order')!.textContent).toContain('1 R 2 R 4 R');
    await act(async () => { fireEvent.click(document.querySelector('.pz-item-dialog__refrain input')!); });
    expect(document.querySelector('.pz-item-dialog__order')!.textContent).toContain('1 2 4');
    await act(async () => { fireEvent.click(document.querySelector('.pz-item-dialog__refrain input')!); });
    await act(async () => { fireEvent.click(btn('Add to plan')); });
    expect(h.addItem).toHaveBeenCalledWith(
      { kind: 'hymn', hymnId: 'amazing-grace', verseOrder: ['1', 'R', '2', 'R', '4', 'R'] }, 'Amazing Grace');
    expect(onClose).toHaveBeenCalled();
  });

  it('View expands the verse text; Display now shows the hymn', async () => {
    render(<ItemDialog target={{ mode: 'new', destination: 'display', kind: 'hymn' }} onClose={() => {}} />);
    await pickHymn();
    expect(document.querySelector('.pz-item-dialog__verse pre')).toBeNull();
    const views = Array.from(document.querySelectorAll('.pz-item-dialog__view'));
    await act(async () => { fireEvent.click(views[1]); });
    expect(document.querySelector('.pz-item-dialog__verse pre')!.textContent).toBe('Twas grace two');
    await act(async () => { fireEvent.click(btn('Display now')); });
    expect(h.show).toHaveBeenCalledWith({ kind: 'hymn', hymnId: 'amazing-grace', verseOrder: ['1', 'R', '2', 'R', '3', 'R', '4', 'R'] }, 0);
  });
});
