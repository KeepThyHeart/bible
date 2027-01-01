import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { Explore } from '@bible/core/browser';
import { madeOpts } from '../../../../../packages/core/src/Explore/__tests__/madeHarness';

vi.mock('react-i18next', async () => (await import('./StepTestKit')).i18nMock());
vi.mock('../../utils/bookNames', () => ({ getLocalizedBookName: (b: number) => `B${b}` }));
const mobile = vi.hoisted(() => ({ value: true }));
vi.mock('../../host/useIsMobile', () => ({ useIsMobile: () => mobile.value }));
import { B, fixture } from './StepTestKit';
import { StudySheet } from './StudySheet';
import type { StudySheetProps } from './StudySheet';

afterEach(() => { cleanup(); mobile.value = true; });

const made = () => fixture(madeOpts());
type Fx = Awaited<ReturnType<typeof made>>;
const open = (fx: Fx, o: Partial<StudySheetProps> = {}) => {
  const onClose = vi.fn();
  const onOpenBible = vi.fn();
  render(<StudySheet ctl={fx.ctl} badgeKey={B} sectionKey="a" title="Study: A" onClose={onClose} onOpenBible={onOpenBible} {...o} />);
  return { onClose, onOpenBible };
};

describe('StudySheet', () => {
  it('has Outline, Passage and Key verses; the outline lists the parts and a tap on a line opens its verses under it', async () => {
    const fx = await made();
    open(fx);
    expect(await screen.findByRole('tab', { name: 'Outline' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Passage' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Key verses' })).toBeTruthy();
    const lines = await waitFor(() => { const l = document.querySelectorAll<HTMLButtonElement>('.explore-study__line'); if (!l.length) throw new Error('no lines'); return [...l]; });
    expect(lines[0]!.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(lines[0]!);
    expect(lines[0]!.getAttribute('aria-expanded')).toBe('true');
    const under = document.getElementById(lines[0]!.getAttribute('aria-controls')!)!;
    await waitFor(() => expect(under.querySelectorAll('.explore-study__verse').length).toBeGreaterThan(0));
    expect(under.querySelector('.explore-study__num')!.textContent).toMatch(/^\d+$/);
    // A second tap closes it.
    fireEvent.click(lines[0]!);
    expect(lines[0]!.getAttribute('aria-expanded')).toBe('false');
  });

  it('Passage: the step\'s part is open first, the others are folded and open on a tap; the version is named', async () => {
    const fx = await made();
    open(fx, { stepKey: 'b', initialTab: 'passage' });
    const folds = await waitFor(() => { const f = [...document.querySelectorAll<HTMLButtonElement>('.explore-fold__btn')]; if (f.length < 3) throw new Error('parts'); return f; });
    const state = folds.map((f) => f.getAttribute('aria-expanded'));
    expect(state.filter((s) => s === 'true').length).toBe(1);
    const current = folds.find((f) => f.getAttribute('aria-expanded') === 'true')!;
    const body = document.getElementById(current.getAttribute('aria-controls')!)!;
    await waitFor(() => expect(body.querySelectorAll('.explore-study__verse').length).toBeGreaterThan(0));
    const closed = folds.find((f) => f.getAttribute('aria-expanded') === 'false')!;
    fireEvent.click(closed);
    expect(closed.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/^Text: /)).toBeTruthy();
  });

  it('Key verses shows each key verse with its reference', async () => {
    const fx = await made();
    open(fx, { initialTab: 'keyVerses' });
    const keys = await waitFor(() => { const k = document.querySelectorAll('.explore-study__key'); if (!k.length) throw new Error('keys'); return [...k]; });
    await waitFor(() => expect(keys[0]!.querySelectorAll('.explore-study__verse').length).toBeGreaterThan(0));
    expect(within(keys[0] as HTMLElement).getByRole('heading').textContent).toMatch(/^B1 1:/);
  });

  it('a passage of more than 80 verses is folded by chapter, and a failed load offers Try again', async () => {
    const fx = await made();
    const verses = (n: number, ch: number): Explore.ShownVerse[] => Array.from({ length: n }, (_, i) => ({ id: 1_000_000 + ch * 1000 + i + 1, text: `v${ch}.${i + 1}` }));
    let fail = true;
    fx.ctl.passage = async () => { if (fail) throw new Error('offline'); return [...verses(50, 1), ...verses(50, 2)]; };
    open(fx, { initialTab: 'passage' });
    expect(await screen.findByText('The text could not be loaded.')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0]!);
    const ch = await waitFor(() => { const c = [...document.querySelectorAll<HTMLButtonElement>('.explore-fold__btn')].filter((b) => /Chapter \d/.test(b.textContent ?? '')); if (c.length !== 2) throw new Error('chapters'); return c; });
    expect(ch[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(ch[1]!.getAttribute('aria-expanded')).toBe('false');
  });

  it('System Back closes it; Open in Bible hands over the ranges and closes without touching the history', async () => {
    const fx = await made();
    const { onClose } = open(fx);
    await screen.findByRole('tab', { name: 'Outline' });
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();
    const second = open(fx, { initialTab: 'keyVerses' });
    await screen.findByRole('tab', { name: 'Outline' });
    await waitFor(() => expect(document.querySelectorAll('.explore-study__key').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: 'Open in Bible' }));
    expect(second.onClose).toHaveBeenCalled();
    expect(second.onOpenBible).toHaveBeenCalledTimes(1);
    expect((second.onOpenBible.mock.calls[0]![0] as Explore.VerseRange[]).length).toBeGreaterThan(0);
  });

  it('says once, quietly, that the question behind it will come back', async () => {
    const fx = await made();
    open(fx, { comesBack: true });
    expect(await screen.findByText('This question will come back once.')).toBeTruthy();
  });

  it('is a dialog on a wide screen', async () => {
    mobile.value = false;
    const fx = await made();
    open(fx);
    expect(await screen.findByRole('tab', { name: 'Outline' })).toBeTruthy();
    expect(document.querySelector('.kth-dialog')).toBeTruthy();
  });
});
