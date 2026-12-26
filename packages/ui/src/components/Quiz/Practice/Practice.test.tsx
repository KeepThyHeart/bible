import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { QuizPractice } from '@bible/core/browser';
import { DEFAULT_PRACTICE_LABELS as L } from './labels';
import { OrderQuestion } from './OrderQuestion';
import { PersistNotice } from './PersistNotice';
import { PracticePanel } from './PracticePanel';
import { QuizModeTabs } from './QuizModeTabs';

afterEach(cleanup);

const B = 58;
const vid = (c: number, v: number) => B * 1_000_000 + c * 1000 + v;
function verses(): QuizPractice.PracticeVerse[] {
  const out: QuizPractice.PracticeVerse[] = [];
  for (let c = 1; c <= 12; c++) {
    for (let v = 1; v <= 20; v++) {
      const w = (n: number) => `word${c}x${v}x${n}`;
      out.push({ id: vid(c, v), book: B, chapter: c, verse: v, text: `${w(1)} spoke ${w(2)}, and ${w(3)} walked ${w(4)}; toward ${w(5)} again`, paragraphStart: v % 5 === 1 });
    }
  }
  return out;
}
const passage = (key: string, title: string, c1: number, c2: number, parts = false): QuizPractice.PracticePassage => ({
  key, title, start: vid(c1, 1), end: vid(c2, 999), summary: { start: vid(c1, 2), end: vid(c1, 2) }, keyVerses: [{ start: vid(c1, 4), end: vid(c1, 4) }],
  parts: parts ? [
    { key: 'p1', title: `${title} one`, start: vid(c1, 1), end: vid(c1, 10) },
    { key: 'p2', title: `${title} two`, start: vid(c1, 11), end: vid(c1, 20) },
    { key: 'p3', title: `${title} three`, start: vid(c2, 1), end: vid(c2, 999) },
  ] : [],
});
const PACK: QuizPractice.PackDef = {
  id: 'kth.heb', title: 'Hebrews', books: [B], reviewStatus: 'unreviewed',
  passages: [passage('a', 'Alpha', 1, 2, true), passage('b', 'Beta', 3, 4), passage('c', 'Gamma', 5, 6), passage('d', 'Delta', 7, 8), passage('e', 'Epsilon', 9, 10), passage('f', 'Zeta', 11, 12)],
};

function memoryPort(): QuizPractice.PracticeRecordPort {
  const rows = new Map<string, QuizPractice.PracticeRow>();
  return {
    async list(c) { return [...rows.values()].filter((r) => r.collection === c).map((r) => ({ key: r.key, value: r.value })); },
    async put(rs) { for (const r of rs) rows.set(`${r.collection}\n${r.key}`, JSON.parse(JSON.stringify(r))); },
  };
}

function makeService(settings?: Partial<QuizPractice.PracticeSettings>) {
  const port = memoryPort();
  const svc = new QuizPractice.PracticeService({
    text: { getBook: async (_t, b) => (b === B ? verses() : []) },
    records: port,
    device: { get: () => 'dev' },
    bookName: (b) => (b === B ? 'Hebrews' : `Book ${b}`),
    chapterCount: (b) => (b === B ? 12 : 2),
    loadPacks: async () => [PACK],
  });
  if (settings) void svc.saveSettings({ ...QuizPractice.DEFAULT_SETTINGS, ...settings });
  return svc;
}

const renderPanel = async (settings?: Partial<QuizPractice.PracticeSettings>, seed = 5) => {
  const svc = makeService(settings);
  const r = render(<PracticePanel service={svc} translation="KJV" currentBook={B} seed={seed} />);
  await screen.findByRole('heading', { level: 3 });
  return { svc, ...r };
};

describe('PracticePanel', () => {
  it('opens straight into a question with the breadcrumb and the question types', async () => {
    await renderPanel();
    const nav = screen.getByRole('navigation', { name: 'Location' });
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Bible', 'Hebrews', 'All']);
    expect(screen.getByRole('button', { name: 'Change question types. Now: Auto' }).textContent).toContain('Auto');
    // Auto starts broad: the whole-book ordering, with the easier gap step (six passages).
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Put these in order: Hebrews');
    expect(screen.getByText('Put these in order')).toBeTruthy();
    // Skip keeps the keyboard on Skip (the new question's own button), unless the new question takes focus itself.
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => {
      const active = document.activeElement as HTMLElement;
      expect(active === screen.queryByRole('button', { name: 'Skip' }) || active.className.includes('kth-practice__option')).toBe(true);
    });
  });

  it('gap step: move buttons never reveal references; Submit marks; sorted: Done and Next right there', async () => {
    await renderPanel();
    const ups = screen.getAllByRole('button', { name: /^Move up: / });
    for (const b of ups) expect(b.getAttribute('aria-label')).not.toMatch(/\d+[:-]/);
    const slot = () => screen.getAllByRole('button', { name: /^Move up: / }).map((b) => b.getAttribute('aria-label')!.replace('Move up: ', ''));
    const order = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByText('Not quite. Move the marked ones.')).toBeTruthy();
    // The marks are not colour alone: each slot card says whether it is in place.
    expect(screen.getAllByText(/^(In place|Out of place)$/)).toHaveLength(slot().length);
    expect(screen.getAllByText('Out of place').length).toBeGreaterThan(0);
    // Sort the slot with the up buttons (bubble sort).
    for (let pass = 0; pass < 4; pass++) {
      const cur = slot();
      for (let k = 1; k < cur.length; k++) {
        if (order.indexOf(cur[k]!) < order.indexOf(cur[k - 1]!)) {
          await userEvent.click(screen.getByRole('button', { name: `Move up: ${cur[k]}` }));
          break;
        }
      }
    }
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByText('Done.')).toBeTruthy();
    const nextBtn = screen.getByRole('button', { name: 'Next' });
    expect(document.activeElement).toBe(nextBtn);
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    await userEvent.click(nextBtn);
    expect(screen.getByRole('heading', { level: 3 }).textContent).toMatch(/Which one is from a different passage/);
  });

  it('orderings use the arrows only; titles or verses', async () => {
    await renderPanel();
    expect(screen.queryByRole('button', { name: 'Order from the start' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Use verses' }));
    expect(screen.queryByRole('button', { name: /^Move up: (Alpha|Beta|Gamma|Delta|Epsilon|Zeta)$/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Move up: / }).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole('button', { name: 'Use titles' })).toBeTruthy();
  });

  it('order from the start (switched off in sessions): a wrong pick says so', async () => {
    const item: QuizPractice.OrderItem = {
      activity: 'order', level: 0, key: 'k', passageKey: null, prompt: { key: 'order.book', args: {} }, verseIds: [], unit: 'passage', scope: 'Hebrews', learnedBy: [],
      cards: PACK.passages.map((p) => ({ text: `verse ${p.key}`, title: p.title!, ref: '', passageKey: p.key })),
    };
    const run = new QuizPractice.OrderRun(item, 'full', () => 0.5, () => false, () => {});
    const el = () => <OrderQuestion run={run} useTitles labels={L} onChange={() => rerender(el())} onNext={() => {}} />;
    const { rerender } = render(el());
    expect(screen.getByText('Which passage comes first?')).toBeTruthy();
    const wrong = screen.getAllByRole('button').find((b) => ['Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'].includes(b.textContent ?? ''))!;
    await userEvent.click(wrong);
    expect(screen.getByText('Not that one.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(screen.getByText('Which passage comes next?')).toBeTruthy();
  });

  it('Different passage: references and the explanation after answering', async () => {
    await renderPanel({ auto: false, activities: ['odd'], levels: [0] });
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(L.promptOdd);
    const options = screen.getAllByRole('button').filter((b) => b.className.includes('kth-practice__option'));
    expect(options).toHaveLength(4);
    expect(options[0]!.textContent).not.toMatch(/\d+:\d+/);
    await userEvent.click(options[0]!);
    expect(screen.getByRole('status', { name: '' }).textContent ?? '').toBeDefined();
    expect(screen.getByText(/The other three are all from/)).toBeTruthy();
    expect(screen.getAllByRole('button').filter((b) => b.className.includes('kth-practice__option'))[0]!.textContent).toMatch(/\d+:\d+/);
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
  });

  it('Fill in the blanks: a wrong word, take it back, then right', async () => {
    await renderPanel({ auto: false, activities: ['blanks'], levels: [2] });
    expect(screen.getByRole('heading', { level: 3 }).textContent).toMatch(/^Fill the blanks: Hebrews \d+:\d+$/);
    const words = () => within(screen.getByRole('group', { name: 'Words' })).getAllByRole('button').map((b) => b.textContent!);
    const use = (w: string) => userEvent.click(within(screen.getByRole('group', { name: 'Words' })).getByRole('button', { name: w }));
    const wrongCount = () => document.querySelectorAll('.kth-practice__blank--wrong').length;
    const empty = () => document.querySelector('span.kth-practice__blank');
    expect(words()).toHaveLength(5);
    // Put a wrong word in the first blank.
    let wrong = '';
    for (const w of words()) {
      await use(w);
      if (wrongCount()) { wrong = w; break; }
      await userEvent.click(screen.getByRole('button', { name: `Take back: ${w}` }));
    }
    expect(wrong).not.toBe('');
    const fillRight = async () => {
      for (let guard = 0; guard < 20 && empty(); guard++) {
        const before = wrongCount();
        for (const w of words()) {
          await use(w);
          if (wrongCount() > before) await userEvent.click(screen.getByRole('button', { name: `Take back: ${w}` }));
          else break;
        }
      }
    };
    while (empty()) await use(words()[0]!);
    expect(screen.getByText('Not quite. Select a word to take it back.')).toBeTruthy();
    for (const b of screen.getAllByRole('button', { name: /^Take back: / })) await userEvent.click(b);
    await fillRight();
    await waitFor(() => expect(screen.getByText('Correct')).toBeTruthy());
    expect(screen.queryByRole('group', { name: 'Words' })).toBeNull();
  });

  it('Question types: Auto greys the options; touching one switches to Manual; one stays checked; Esc cancels', async () => {
    await renderPanel();
    await userEvent.click(screen.getByRole('button', { name: 'Change question types. Now: Auto' }));
    const dialog = screen.getByRole('dialog', { name: 'Question types' });
    expect(within(dialog).getByRole('radio', { name: /Auto/ }).getAttribute('aria-checked')).toBe('true');
    expect(dialog.querySelector('.kth-practice__options--muted')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Put in order' }));
    expect(within(dialog).getByRole('radio', { name: /Manual/ }).getAttribute('aria-checked')).toBe('true');
    expect(within(dialog).getByRole('button', { name: 'Put in order' }).getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Different passage' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Fill in the blanks' })); // the last one stays
    expect(within(dialog).getByRole('button', { name: 'Fill in the blanks' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change question types. Now: Auto' })).toBeTruthy();
    // Again, and apply.
    await userEvent.click(screen.getByRole('button', { name: 'Change question types. Now: Auto' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Put in order' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Different passage' }));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('button', { name: 'Change question types. Now: Manual' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 3 }).textContent).toMatch(/^Fill the blanks/));
  });

  it('Difficulty: Medium by default, kept per book apart from Auto/Manual; Easy blanks the best-known verses', async () => {
    const rated: QuizPractice.PackDef = { id: 'kth.wellknown.heb', books: [B], reviewStatus: 'unreviewed', passages: [],
      wellKnown: [{ verse: vid(1, 7), fame: 5 }, { verse: vid(3, 9), fame: 4 }] };
    const svc = new QuizPractice.PracticeService({
      text: { getBook: async (_t, b) => (b === B ? verses() : []) },
      records: memoryPort(), device: { get: () => 'dev' },
      bookName: (b) => (b === B ? 'Hebrews' : `Book ${b}`), chapterCount: (b) => (b === B ? 12 : 2),
      loadPacks: async () => [rated, PACK],
    });
    void svc.saveSettings({ ...QuizPractice.DEFAULT_SETTINGS, auto: false, activities: ['blanks'], levels: [2], selection: { 'kth.heb': ['a', 'b'] } });
    render(<PracticePanel service={svc} translation="KJV" currentBook={B} seed={5} />);
    await screen.findByRole('heading', { level: 3 });
    await userEvent.click(screen.getByRole('button', { name: 'Change question types. Now: Manual' }));
    const dialog = screen.getByRole('dialog', { name: 'Question types' });
    const group = within(dialog).getByRole('radiogroup', { name: 'Difficulty' });
    expect(within(group).getByRole('radio', { name: /Medium/ }).getAttribute('aria-checked')).toBe('true');
    await userEvent.click(within(group).getByRole('radio', { name: /Easy/ }));
    expect(within(dialog).getByRole('radio', { name: /Manual/ }).getAttribute('aria-checked')).toBe('true');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(async () => expect((await svc.loadSettings()).difficulty).toEqual({ 'kth.heb': 'easy' }));
    for (let k = 0; k < 6; k++) {
      await waitFor(() => expect(screen.getByRole('heading', { level: 3 }).textContent).toMatch(/^Fill the blanks: Hebrews (1:7|3:9)$/));
      await userEvent.click(screen.getByRole('button', { name: 'Skip' }));
    }
    await userEvent.click(screen.getByRole('button', { name: 'Change question types. Now: Manual' }));
    expect(within(screen.getByRole('radiogroup', { name: 'Difficulty' })).getByRole('radio', { name: /Easy/ }).getAttribute('aria-checked')).toBe('true');
  });

  it('Location: passages with progress, Not complete, Done narrows the breadcrumb; Bible lists the books; Esc cancels', async () => {
    await renderPanel();
    await userEvent.click(screen.getByRole('button', { name: 'Hebrews' }));
    const dialog = await screen.findByRole('dialog', { name: 'Where to practice' });
    const rows = await within(dialog).findAllByRole('button', { pressed: false });
    expect(rows.map((r) => r.textContent)).toContain('1-2Alpha0 of 3');
    // No passage selected = the whole book, and the pop-up says so.
    expect(within(dialog).getByRole('button', { name: 'Whole book' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(dialog).getByText(L.wholeBookNote)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: /^3-4Beta/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^5-6Gamma/ }));
    expect(within(dialog).getByRole('button', { name: /^3-4Beta/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(dialog).getByText('2 selected')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Whole book' }).getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Location' })).getByRole('button', { name: '3-6' })).toBeTruthy());
    // Bible: the book list; picking another book shows its passages; Esc cancels everything.
    await userEvent.click(screen.getByRole('button', { name: 'Bible' }));
    const d2 = await screen.findByRole('dialog');
    await userEvent.click(await within(d2).findByRole('button', { name: 'Book 1' }));
    expect(await within(d2).findByRole('button', { name: /^1.*0 of 3$/ })).toBeTruthy();
    expect(within(within(d2).getByRole('navigation', { name: 'Folder' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Bible', 'Book 1']);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(screen.getByRole('navigation', { name: 'Location' })).getByRole('button', { name: 'Hebrews' })).toBeTruthy();
  });

  it('Study this first: shows references and text; Esc closes; the question then does not count', async () => {
    const { svc } = await renderPanel({ auto: false, activities: ['odd'], levels: [0] });
    await userEvent.click(screen.getByRole('button', { name: 'Study this first' }));
    const dialog = screen.getByRole('dialog', { name: 'Study' });
    expect(within(dialog).getByText('1-2')).toBeTruthy();
    expect(within(dialog).getByText('Alpha')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    const odd = screen.getAllByRole('button').filter((b) => b.className.includes('kth-practice__option'));
    for (const o of odd) { await userEvent.click(o); break; }
    await act(async () => { await svc.store.flush(); });
    const passed = await svc.store.loadPassed('kth.heb');
    expect([...passed.values()].every((s) => !s.has('odd'))).toBe(true);
  });

  it('says so when no Bible is open', async () => {
    render(<PracticePanel service={makeService()} translation="" />);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', L.noBible);
  });
});

describe('text first: a pack with no strings at all', () => {
  // No pack title, passage or part titles: only structure and verse references; the Bible supplies the text.
  const BARE: QuizPractice.PackDef = {
    ...PACK,
    title: undefined,
    passages: PACK.passages.map(({ title: _t, ...p }) => ({ ...p, parts: p.parts.map(({ title: _pt, ...x }) => x) })),
  };
  // Marked labels stand in for another UI language, so a pack string or hard-coded English (or a blank) would show.
  let n = 0;
  const mark = (v: string, _k: string) => `«${++n}» ${(v.match(/\{\w+\}/g) ?? []).join(' ')}`.trim();
  const FOREIGN = Object.fromEntries(Object.entries(L).map(([k, v]) => [k,
    typeof v === 'string' ? mark(v, k)
      : Array.isArray(v) ? v.map((x, i) => mark(x, `level${i}`))
        : Object.fromEntries(Object.entries(v).map(([a, x]) => [a, mark(x as string, a)]))])) as unknown as typeof L;
  const english = Object.values(L).flatMap((v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v : Object.values(v)))
    .flatMap((v) => v.split(/\{\w+\}/)).map((x) => x.trim()).filter((x) => x.length >= 4);
  const noEnglish = () => {
    const text = document.body.textContent ?? '';
    for (const e of english) expect(text, `English label leaked: ${e}`).not.toContain(e);
  };
  const bareService = (settings: Partial<QuizPractice.PracticeSettings>) => {
    const svc = new QuizPractice.PracticeService({
      text: { getBook: async (_t, b) => (b === B ? verses() : []) },
      records: memoryPort(),
      device: { get: () => 'dev' },
      bookName: (b) => (b === B ? 'Hébreux' : `Livre ${b}`),
      chapterCount: (b) => (b === B ? 12 : 2),
      loadPacks: async () => [BARE],
    });
    void svc.saveSettings({ ...QuizPractice.DEFAULT_SETTINGS, ...settings });
    return svc;
  };

  for (const activity of ['order', 'odd', 'blanks'] as const) {
    for (const level of [0, 1, 2] as const) {
      it(`${activity} at level ${level}: verses stand in, no blank labels, no English`, async () => {
        render(<PracticePanel service={bareService({ auto: false, activities: [activity], levels: [level] })} translation="KJV" currentBook={B} seed={3} labels={FOREIGN} />);
        const heading = await screen.findByRole('heading', { level: 3 });
        expect(heading.textContent!.trim()).not.toBe('');
        // The breadcrumb names the book in the UI language (book names, not pack strings).
        const nav = screen.getByRole('navigation', { name: FOREIGN.location });
        expect(within(nav).getByRole('button', { name: 'Hébreux' })).toBeTruthy();
        // Cards, options and words carry verse text; none is empty.
        for (const el of document.querySelectorAll('.kth-practice__line-text, .kth-practice__option, .kth-practice__word')) {
          expect(el.textContent!.trim()).not.toBe('');
        }
        // No titles/verses toggle without titles.
        expect(screen.queryByRole('button', { name: FOREIGN.useVerses })).toBeNull();
        // Answer something: the explanation uses references.
        const first = document.querySelector<HTMLElement>('.kth-practice__option, .kth-practice__word');
        if (first) await userEvent.click(first);
        if (activity === 'odd') expect(document.querySelector('.kth-practice__result')!.textContent).toMatch(/\d/);
        // Study: references and text, nothing blank.
        await userEvent.click(screen.getByRole('button', { name: FOREIGN.study }));
        const study = screen.getByRole('dialog', { name: FOREIGN.studyTitle });
        const rows = within(study).getAllByRole('definition');
        expect(rows.length).toBeGreaterThan(0);
        for (const dd of rows) expect(dd.textContent!.trim()).not.toBe('');
        for (const dt of within(study).getAllByRole('term')) expect(dt.textContent).toMatch(/\d/);
        noEnglish();
        await userEvent.keyboard('{Escape}');
        // Location: every passage row shows its reference and a stand-in verse.
        await userEvent.click(within(nav).getByRole('button', { name: 'Hébreux' }));
        const where = await screen.findByRole('dialog', { name: FOREIGN.whereTitle });
        await waitFor(() => expect(where.querySelectorAll('.kth-practice__rows--passages .kth-practice__row')).toHaveLength(6));
        for (const row of where.querySelectorAll('.kth-practice__rows--passages .kth-practice__row')) {
          expect(row.querySelector('.kth-practice__row-ref')!.textContent).toMatch(/\d/);
          expect(row.querySelector('.kth-practice__row-main')!.textContent).toMatch(/word\d/);
        }
        noEnglish();
        await userEvent.keyboard('{Escape}');
      });
    }
  }
});

describe('small components', () => {
  it('PersistNotice hides Create account without a handler', async () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<PersistNotice onDismiss={onDismiss} labels={L} />);
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    // No way to sign up here: the notice does not ask for it.
    expect(screen.getByRole('note').textContent).not.toContain(L.noticeSignUp);
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDismiss).toHaveBeenCalled();
    const onCreate = vi.fn();
    rerender(<PersistNotice onDismiss={onDismiss} onCreateAccount={onCreate} labels={L} />);
    expect(screen.getByRole('note').textContent).toContain(L.noticeSignUp);
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(onCreate).toHaveBeenCalled();
  });

  it('QuizModeTabs switches with arrow keys', async () => {
    const onMode = vi.fn();
    render(<QuizModeTabs mode="quiz" onMode={onMode} labels={{ quiz: 'Quiz', practice: 'Practice' }} />);
    screen.getByRole('tab', { name: 'Quiz' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onMode).toHaveBeenCalledWith('practice');
  });
});
