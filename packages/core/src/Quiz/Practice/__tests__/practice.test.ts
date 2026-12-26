import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../../Exercises/rng';
import {
  BlanksRun, OddRun, OrderRun, PracticeProgressStore, PracticeSession, ODD_FLOOR,
  blankableWords, buildPackText, computeUsable, defaultOrderMode, genericBook, isComplete, makeBlanks, makeOdd, passageActivities,
  makeOrder, packBook, parseSettings, phrases, rangeLabel, selectionLabel, tokens, withParagraphParts,
} from '../index';
import type { GenContext, PracticeBook, PracticeVerse } from '../index';
import { TEST_PACK, fakeBook, memoryPort } from './helpers';

const names = (b: number) => (b === 45 ? 'Romans' : `Book${b}`);
const book = (): PracticeBook => packBook(TEST_PACK, names);
const ctx = (seed = 1, b: PracticeBook = book(), verses: PracticeVerse[] = fakeBook()): GenContext => ({
  book: b, text: buildPackText(b, 'T', verses), bookName: names, rng: mulberry32(seed),
});
const none = new Set<string>();

describe('verseFilter', () => {
  const v = (id: number, text: string, b = 1): PracticeVerse => ({ id: b * 1_000_000 + id, book: b, chapter: 1, verse: id, text });
  it('drops short verses, excluded verses and near duplicates of earlier ones', () => {
    const long = 'the lord said unto moses go in unto pharaoh and tell him thus';
    const verses = [
      v(1, 'Jesus wept.'), v(2, long), v(3, long + ' today'),
      v(4, 'a completely different sentence about sheep and goats in the field'),
      v(5, 'another entirely unrelated sentence regarding bread wine and oil'),
    ];
    expect(computeUsable(verses, new Set([verses[4]!.id]))).toEqual([false, true, false, true, false]);
  });
  it('unspaced scripts use graphemes', () => {
    expect(computeUsable([v(1, '太初有道道與神同在'), v(2, '太初有道，道與神同在，道就是神，萬物都是藉著他造的')], new Set())).toEqual([false, true]);
  });
});

describe('textSplit', () => {
  it('splits phrases after clause punctuation, else into even word chunks', () => {
    expect(phrases('God, who at sundry times, spake unto the fathers; by the prophets,')).toEqual(
      ['God,', 'who at sundry times,', 'spake unto the fathers;', 'by the prophets,']);
    expect(phrases('Jesus Christ the same yesterday and to day and for ever')).toHaveLength(4);
    expect(phrases('太初有道，道與神同在，道就是神。')).toEqual(['太初有道，', '道與神同在，', '道就是神。']);
    expect(phrases('a, b, c, d, e, f, g, h, i, j, k').length).toBeLessThanOrEqual(8);
  });
  it('tokens give the verse back; only words of 3+ letters may be blanked', () => {
    const t = 'Let us hold fast the profession of our faith without wavering;';
    expect(tokens(t).map((x) => x.text).join('')).toBe(t);
    expect(blankableWords(t)).toEqual(['Let', 'hold', 'fast', 'the', 'profession', 'our', 'faith', 'without', 'wavering']);
  });
});

describe('books', () => {
  it('a book without a pack: chapters; a one-chapter book: groups of about six verses', () => {
    expect(genericBook(1, 'Genesis').passages).toHaveLength(50);
    const jude = genericBook(65, 'Jude');
    expect(jude.passages.length).toBe(4);
    expect(jude.passages[0]!.start).toBe(65_001_001);
    expect(jude.passages.at(-1)!.end).toBe(65_001_999);
  });
  it('labels ranges without the book name and merges selected runs', () => {
    const b = book();
    expect(rangeLabel(b, b.passages[0]!, names)).toBe('1-2');
    expect(rangeLabel(b, { start: 45_001_005, end: 45_001_005 }, names)).toBe('1:5');
    expect(selectionLabel(b, ['a', 'b', 'd'], names)).toBe('1-5, 9-10');
    expect(selectionLabel(b, [], names)).toBeNull();
    expect(selectionLabel(b, b.passages.map((p) => p.key), names)).toBeNull();
    // "To the end of the chapter" shows the last verse unless whole chapters are meant.
    const philemon = genericBook(57, 'Philemon', 1);
    expect(philemon.passages.map((p) => rangeLabel(philemon, p, names))).toEqual(['1-7', '8-14', '15-21', '22-25']);
    expect(rangeLabel(b, { start: 45_003_021, end: 45_004_999 }, names)).toBe('3:21-4:25');
  });
  it('passages without parts get paragraphs as parts', () => {
    const b = book();
    const withParts = withParagraphParts(b, buildPackText(b, 'T', fakeBook()));
    expect(withParts.passages[0]!.parts.map((p) => p.key)).toEqual(['a1', 'a2', 'a3']); // pack parts kept
    expect(withParts.passages[1]!.parts).toHaveLength(12); // 3 chapters x 4 paragraphs
    expect(withParts.passages[1]!.parts[0]).toMatchObject({ start: 45_003_001, end: 45_003_005 });
  });
});

describe('Put in order', () => {
  it('whole book: one card per passage, in order, title and stand-in verse', () => {
    const c = ctx();
    const item = makeOrder(c, 0, c.book.passages[0]!, c.book.passages, none)!;
    expect(item.cards.map((x) => x.passageKey)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(item.cards[0]).toMatchObject({ title: 'Alpha', ref: '1-2' });
    expect(item.cards[0]!.text).toContain('w45x1x3x1'); // the summary verse
    expect(item.cards[5]!.title).toBeUndefined();
    expect(item.cards[5]!.text).toContain('w45x14x1x1'); // no summary: the first usable verse
  });
  it('inside a passage needs three parts; inside a verse orders its phrases', () => {
    const c = ctx();
    expect(makeOrder(c, 1, c.book.passages[1]!, c.book.passages, none)).toBeNull();
    const parts = makeOrder(c, 1, c.book.passages[0]!, c.book.passages, none)!;
    expect(parts.cards.map((x) => x.title)).toEqual(['A one', 'A two', 'A three']);
    const verse = makeOrder(c, 2, c.book.passages[1]!, c.book.passages, none)!;
    expect(verse.unit).toBe('phrase');
    expect(verse.cards.length).toBeGreaterThanOrEqual(3);
    expect(verse.verse!.text.startsWith(verse.cards[0]!.text)).toBe(true);
  });
  it('the gap step: a shuffled slot of 3-4; book level passes the slot cards only when all are right on the first Submit', () => {
    const c = ctx(7);
    const item = makeOrder(c, 0, c.book.passages[0]!, c.book.passages, none)!;
    expect(defaultOrderMode(item, false)).toBe('gap');
    expect(defaultOrderMode(item, true)).toBe('full');
    const sort = (r: OrderRun) => { for (let k = 0; k < r.end - r.start; k++) r.move(r.arrangement.indexOf(r.start + k), k); };
    // An unchanged Submit is wrong (the slot never starts sorted) and passes nothing, not even the cards that
    // happened to start in their place.
    const passed: string[][] = [];
    const run = new OrderRun(item, 'gap', mulberry32(3), () => false, (k) => passed.push(k));
    const size = run.end - run.start;
    expect(size === 3 || size === 4).toBe(true);
    expect(run.arrangement).not.toEqual(Array.from({ length: size }, (_, k) => run.start + k));
    expect(run.submit()).toBe(false);
    expect(run.marks).toHaveLength(size);
    expect(passed).toEqual([]);
    // Sort it: a second Submit is right but passes nothing (the first try missed).
    sort(run);
    expect(run.marks).toBeNull();
    expect(run.submit()).toBe(true);
    expect(run.done).toBe(true);
    expect(passed).toEqual([]);
    // Right on the first Submit: every slot card's passage passes.
    const ok = new OrderRun(item, 'gap', mulberry32(3), () => false, (k) => passed.push(k));
    sort(ok);
    expect(ok.submit()).toBe(true);
    const slotKeys = item.cards.slice(ok.start, ok.end).map((x) => x.passageKey);
    expect(passed).toEqual([[...new Set(slotKeys)]]);
  });
  it('inside a passage, the gap step passes the passage only when right first time and not studied', () => {
    const b = withParagraphParts(book(), buildPackText(book(), 'T', fakeBook()));
    const c = ctx(1, b);
    const item = makeOrder(c, 1, b.passages[1]!, b.passages, none)!; // 12 paragraph parts
    const sorted = (run: OrderRun) => { for (let k = 0; k < run.arrangement.length; k++) run.move(run.arrangement.indexOf(run.start + k), k); };
    const passed: string[][] = [];
    const ok = new OrderRun(item, 'gap', mulberry32(5), () => false, (k) => passed.push(k));
    sorted(ok);
    expect(ok.submit()).toBe(true);
    expect(passed).toEqual([['b']]);
    const studied = new OrderRun(item, 'gap', mulberry32(5), () => true, (k) => passed.push(k));
    sorted(studied);
    studied.submit();
    expect(passed).toHaveLength(1);
  });
  it('order from the start: a few next choices; a wrong pick marks the miss', () => {
    const c = ctx(2);
    const item = makeOrder(c, 0, c.book.passages[0]!, c.book.passages, none)!;
    const passed: string[] = [];
    const run = new OrderRun(item, 'full', mulberry32(9), () => false, (k) => passed.push(...k));
    const first = run.choices();
    expect(first.length).toBeLessThanOrEqual(4);
    expect(first).toContain(0);
    expect(run.choices()).toBe(first); // stable until a pick
    const wrong = first.find((i) => i !== 0)!;
    expect(run.pick(wrong)).toBe(false);
    expect(run.wrong).toBe(wrong);
    expect(run.pick(0)).toBe(true); // right, but not first try: no pass for 'a'
    expect(passed).toEqual([]);
    expect(run.pick(1)).toBe(true); // first try: passes 'b'
    expect(passed).toEqual(['b']);
    for (let i = 2; i < item.cards.length; i++) run.pick(i);
    expect(run.done).toBe(true);
    expect(passed).toEqual(['b', 'c', 'd', 'e', 'f']);
  });
  it('short lists (four or fewer) are arranged whole', () => {
    const c = ctx();
    const item = makeOrder(c, 1, c.book.passages[0]!, c.book.passages, none)!;
    expect(item.cards.length).toBeLessThanOrEqual(4);
    for (let seed = 1; seed <= 10; seed++) {
      const run = new OrderRun(item, 'gap', mulberry32(seed), () => false, () => {});
      expect([run.start, run.end]).toEqual([0, item.cards.length]);
      expect(run.submit()).toBe(false); // never starts sorted
    }
  });
});

describe('Different passage', () => {
  it('three from one passage; the odd one far enough away, in another passage', () => {
    for (const level of [0, 1, 2] as const) {
      for (let seed = 1; seed <= 15; seed++) {
        const c = ctx(seed);
        const p = c.book.passages[2]!;
        const item = makeOdd(c, level, p, none)!;
        expect(item).not.toBeNull();
        expect(item.options).toHaveLength(4);
        const at = (o: { text: string }) => c.text.verses.findIndex((v) => v.text === o.text);
        const three = item.options.filter((o) => !o.odd).map(at);
        const odd = at(item.options.find((o) => o.odd)!);
        expect(three.every((i) => c.text.passageAt(i) === 2)).toBe(true);
        expect(c.text.passageAt(odd)).not.toBe(2);
        const near = (i: number, list: number[]) => Math.min(...list.filter((j) => j !== i).map((j) => Math.abs(i - j)));
        const within = Math.max(...three.map((i) => near(i, three)));
        const dist = Math.min(...three.map((i) => Math.abs(i - odd)));
        expect(dist).toBeGreaterThanOrEqual(Math.max(ODD_FLOOR[level], 2 * within));
      }
    }
  });
  it('is deterministic for a seed; passes only right and unstudied', () => {
    expect(makeOdd(ctx(4), 1, book().passages[3]!, none)).not.toBeNull();
    expect(makeOdd(ctx(4), 1, book().passages[3]!, none)).toEqual(makeOdd(ctx(4), 1, book().passages[3]!, none));
    const item = makeOdd(ctx(4), 1, book().passages[3]!, none)!;
    const oddAt = item.options.findIndex((o) => o.odd);
    const passed: string[][] = [];
    const run = new OddRun(item, () => false, (k) => passed.push(k));
    expect(run.choose(oddAt)).toBe(true);
    expect(run.choose((oddAt + 1) % 4)).toBe(true); // one answer only
    expect(passed).toEqual([['d']]);
    const wrong = new OddRun(item, () => false, (k) => passed.push(k));
    expect(wrong.choose((oddAt + 1) % 4)).toBe(false);
    const studied = new OddRun(item, () => true, (k) => passed.push(k));
    studied.choose(oddAt);
    expect(passed).toHaveLength(1);
    expect(item.oddPassageRef).not.toBe(item.passageRef);
  });
  it('needs two passages', () => {
    const one: PracticeBook = { ...book(), passages: [book().passages[0]!] };
    expect(makeOdd(ctx(1, one), 0, one.passages[0]!, none)).toBeNull();
    expect(isComplete(one, one.passages[0]!, new Set(['order', 'blanks']))).toBe(true);
    expect(isComplete(book(), book().passages[0]!, new Set(['order', 'blanks']))).toBe(false);
  });
  it('a passage shorter than three verses is complete without it (Psalm 117)', () => {
    const psalms = genericBook(19, 'Psalms', 150);
    const p117 = psalms.passages[116]!;
    const p118 = psalms.passages[117]!;
    expect(passageActivities(psalms, p117)).toEqual(['order', 'blanks']);
    expect(passageActivities(psalms, p118)).toEqual(['order', 'odd', 'blanks']);
    expect(isComplete(psalms, p117, new Set(['order', 'blanks']))).toBe(true);
    expect(isComplete(psalms, p118, new Set(['order', 'blanks']))).toBe(false);
  });
});

describe('Fill in the blanks', () => {
  it('key verses at the whole-book level, part summaries inside a passage, more blanks inside a verse', () => {
    const c = ctx();
    const a = c.book.passages[0]!;
    const k = makeBlanks(c, 0, a, none)!;
    expect(k.verseIds).toEqual([45_001_005]);
    expect(k.answers).toHaveLength(2);
    const part = makeBlanks(c, 1, a, none)!;
    expect([45_001_002, 45_001_012, 45_002_004]).toContain(part.verseIds[0]);
    const deep = makeBlanks(c, 2, a, none)!;
    expect(deep.answers).toHaveLength(3);
    let n = 0;
    expect(deep.tokens.map((t) => ('text' in t ? t.text : deep.answers[n++])).join('')).toBe(deep.fullText);
    expect(deep.bank).toHaveLength(5);
    expect(deep.answers.every((w) => deep.bank.includes(w))).toBe(true);
  });
  it('a wrong word marks the miss; take it back and finish: done, but no pass', () => {
    const item = makeBlanks(ctx(3), 2, book().passages[1]!, none)!;
    const passed: string[][] = [];
    const run = new BlanksRun(item, () => false, (k) => passed.push(k));
    const wrongIdx = item.bank.findIndex((w) => w !== item.answers[0]);
    run.use(wrongIdx);
    expect(run.missed).toBe(true);
    expect(run.isRight(0)).toBe(false);
    expect(run.clear(0)).toBe(true);
    item.answers.forEach((w) => run.use(item.bank.findIndex((b, i) => b === w && !run.filled.includes(i))));
    expect(run.done).toBe(true);
    expect(passed).toEqual([]);
    const clean = new BlanksRun(item, () => false, (k) => passed.push(k));
    item.answers.forEach((w) => clean.use(item.bank.findIndex((b, i) => b === w && !clean.filled.includes(i))));
    expect(passed).toEqual([['b']]);
    expect(clean.available()).toHaveLength(item.bank.length - item.answers.length);
  });
});

describe('PracticeSession', () => {
  const open = async (opts: Partial<ConstructorParameters<typeof PracticeSession>[0]> = {}, port = memoryPort(), device = 'dev-1') => {
    const b = withParagraphParts(book(), buildPackText(book(), 'T', fakeBook()));
    const store = new PracticeProgressStore(port, { get: () => device });
    const passed = await store.loadPassed(b.id);
    return new PracticeSession({
      book: b, text: buildPackText(b, 'T', fakeBook()), store, passed, activities: ['order', 'odd', 'blanks'],
      levels: [0, 1, 2], selection: [], seed: 11, bookName: names, ...opts,
    });
  };
  it('cycles every activity at the broadest level first, then deeper', async () => {
    const s = await open();
    const seen = Array.from({ length: 9 }, () => { const r = s.next()!; return `${r.item.activity}@${r.item.level}`; });
    expect(seen).toEqual(['order@0', 'odd@0', 'blanks@0', 'order@1', 'odd@1', 'blanks@1', 'order@2', 'odd@2', 'blanks@2']);
  });
  it('manual: only the chosen activities and levels; the selection limits the passages', async () => {
    const s = await open({ activities: ['blanks'], levels: [2], selection: ['c', 'd'] });
    for (let i = 0; i < 10; i++) {
      const r = s.next()!;
      expect(r.item.activity).toBe('blanks');
      expect(r.item.level).toBe(2);
      expect(['c', 'd']).toContain(r.item.passageKey);
    }
  });
  it('an ordering of a selection of three or more orders just those passages', async () => {
    const s = await open({ activities: ['order'], levels: [0], selection: ['b', 'd', 'f'] });
    expect((s.next()!.item as { cards: Array<{ passageKey: string }> }).cards.map((c) => c.passageKey)).toEqual(['b', 'd', 'f']);
    const all = await open({ activities: ['order'], levels: [0], selection: ['b'] });
    expect((all.next()!.item as { cards: unknown[] }).cards).toHaveLength(6);
  });
  it('studying means the question does not count; passes are written per device and unioned', async () => {
    const port = memoryPort();
    const s = await open({ activities: ['odd'], levels: [0] }, port);
    const r1 = s.next() as OddRun;
    expect(s.study().length).toBe(6); // every passage
    r1.choose(r1.item.options.findIndex((o) => o.odd));
    expect(s.passes).toBe(0);
    const r2 = s.next() as OddRun;
    expect(s.studied).toBe(false);
    r2.choose(r2.item.options.findIndex((o) => o.odd));
    expect(s.passes).toBe(1);
    expect(s.passedIn(r2.item.passageKey!).has('odd')).toBe(true);
    await s.flush();
    expect([...port.rows.keys()]).toEqual([`passed\nkth.test|dev-1`]);
    // Another device adds its own row; both count.
    const other = await open({ activities: ['blanks'], levels: [2], selection: ['a'] }, port, 'dev-2');
    const b = other.next() as BlanksRun;
    b.item.answers.forEach((w) => b.use(b.item.bank.findIndex((x, i) => x === w && !b.filled.includes(i))));
    await other.flush();
    const store = new PracticeProgressStore(port, { get: () => 'dev-3' });
    const union = await store.loadPassed('kth.test');
    expect(union.get('a')?.has('blanks')).toBe(true);
    expect(union.get(r2.item.passageKey!)?.has('odd')).toBe(true);
  });
  it('every ordering is arranged with the arrows: long, short and learned lists', async () => {
    const s = await open({ activities: ['order'], passed: new Map(book().passages.map((p) => [p.key, new Set(['order' as const])])) });
    const sizes = new Set<boolean>();
    for (let i = 0; i < 30; i++) {
      const r = s.next() as OrderRun;
      sizes.add(r.item.cards.length > 4);
      expect(r.mode).toBe('gap');
      expect(s.canSwitchOrderMode).toBe(false);
      s.setOrderMode('full');
      expect(s.current).toBe(r);
    }
    expect(sizes.size).toBe(2);
  });
  it('with "order from the start" on, switching the ordering mode starts the same question over', async () => {
    const s = await open({ activities: ['order'], levels: [0], orderFromStart: true });
    const r = s.next() as OrderRun;
    expect(r.mode).toBe('gap');
    s.setOrderMode('full');
    const again = s.current as OrderRun;
    expect(again.mode).toBe('full');
    expect(again.item).toBe(r.item);
    expect(s.hasTitles).toBe(true);
    s.setUseTitles(false);
    expect(s.useTitles).toBe(false);
  });
});

describe('settings', () => {
  it('parses defaults and drops junk; never leaves a group empty', () => {
    expect(parseSettings(null)).toMatchObject({ auto: true, activities: ['order', 'odd', 'blanks'], levels: [0, 1, 2] });
    expect(parseSettings({ auto: false, activities: ['blanks', 'nope'], levels: [], book: 70, selection: { x: ['a', 3] } }))
      .toEqual({ auto: false, activities: ['blanks'], levels: [0, 1, 2], selection: { x: ['a'] }, difficulty: {} });
  });
});
