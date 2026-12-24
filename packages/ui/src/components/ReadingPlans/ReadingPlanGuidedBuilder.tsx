/**
 * ReadingPlanGuidedBuilder: "Help me build one" (task 0281, round 3). Three small steps, one decision each:
 * 1. what to read (ready-made groups and/or books, and an order), 2. how long, 3. how to divide it (one stream or
 * several, together or alternating; chapters, paragraphs or verses). "Build plan" hands the days to the editor,
 * which is step 4 (review). Controlled: the choices and the step live in the parent, so Back from the editor
 * returns here with every choice kept. Renders no dialog chrome.
 */
import { useId, useMemo } from 'react';
import type { ReactNode } from 'react';
import { ReadingPlans, getBookName } from '@bible/core/browser';
import { Radio } from '../Checkbox';
import { WeekdayPicker } from './WeekdayPicker';
import { formatPassage } from './passageList';
import {
  PLAN_GROUPS, booksToScope, buildGuidedPlan, chapterTotal, samePick, severalStreams, streamsOf, toggleBook, togglePick,
} from './planBuilderModel';
import type { GroupKey, GuidedChoices, GuidedProblem, PickItem } from './planBuilderModel';

export type GuidedStep = 1 | 2 | 3;

export interface ReadingPlanGuidedBuilderLabels {
  stepOf: (step: number, total: number) => string;
  stepWhat: string;
  stepLength: string;
  stepDivide: string;
  groups: string;
  groupNames: Record<GroupKey, string>;
  books: string;
  booksShow: string;
  booksHint: string;
  manualNote: string;
  startOver: string;
  oldTestament: string;
  newTestament: string;
  picked: string;
  pickedNone: string;
  removePick: (name: string) => string;
  order: string;
  orderAsPicked: string;
  orderCanonical: string;
  orderChronological: string;
  pickedSummary: (books: number, chapters: number) => string;
  lengthDays: string;
  lengthDaysUnit: string;
  lengthEndDate: string;
  lengthWeekdays: string;
  lengthWeekdaysHint: string;
  lengthPerDay: string;
  lengthPerDayUnit: string;
  streams: string;
  streamsOne: string;
  streamsSeveral: (names: string) => string;
  together: string;
  togetherHint: string;
  alternate: string;
  alternateHint: string;
  split: string;
  splitChapter: string;
  splitChapterHint: string;
  splitParagraph: string;
  splitParagraphHint: string;
  splitVerse: string;
  splitVerseHint: string;
  preview: string;
  previewSummary: (days: number, minutes: number) => string;
  previewDay: (day: number, readings: string) => string;
  previewMore: (days: number) => string;
  noteFewerDays: (days: number) => string;
  noteSplitChapters: string;
  problem: Record<GuidedProblem, string>;
  back: string;
  next: string;
  build: string;
}

export const DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS: ReadingPlanGuidedBuilderLabels = {
  stepOf: (s, t) => `Step ${s} of ${t}`,
  stepWhat: 'What do you want to read?',
  stepLength: 'How long should it take?',
  stepDivide: 'How should the days be divided?',
  groups: 'Ready-made groups',
  groupNames: {
    bible: 'Whole Bible', ot: 'Old Testament', nt: 'New Testament', law: 'Law (Genesis to Deuteronomy)',
    history: 'History (Joshua to Esther)', wisdom: 'Wisdom and Poetry', psalms: 'Psalms', proverbs: 'Proverbs',
    psalmsProverbs: 'Psalms and Proverbs', prophets: 'All Prophets',
    majorProphets: 'Major Prophets', minorProphets: 'Minor Prophets', gospels: 'Gospels', gospelsActs: 'Gospels and Acts',
    epistles: 'All Epistles', pauline: "Paul's Epistles", general: 'General Epistles',
  },
  books: 'Single books',
  booksShow: 'Choose single books',
  booksHint: 'Books in the groups you chose are already on. Changing a book switches to choosing single books.',
  manualNote: 'You are choosing single books, so the groups are off.',
  startOver: 'Start over',
  oldTestament: 'Old Testament',
  newTestament: 'New Testament',
  picked: 'Your choice',
  pickedNone: 'Nothing chosen yet. Choose a group or a book.',
  removePick: (n) => `Remove ${n}`,
  order: 'Order',
  orderAsPicked: 'In the order chosen',
  orderCanonical: 'Bible order',
  orderChronological: 'Chronological (events in time order)',
  pickedSummary: (b, c) => `${b} ${b === 1 ? 'book' : 'books'}, ${c} ${c === 1 ? 'chapter' : 'chapters'}`,
  lengthDays: 'A number of days',
  lengthDaysUnit: 'days',
  lengthEndDate: 'Finish by a date',
  lengthWeekdays: 'Read on',
  lengthWeekdaysHint: 'Counted from today, on these days only. Choose the same days when you start the plan.',
  lengthPerDay: 'An amount each day',
  lengthPerDayUnit: 'chapters a day',
  streams: 'Streams',
  streamsOne: 'One list, read straight through',
  streamsSeveral: (n) => `Separate streams: ${n}`,
  together: 'Every day, side by side',
  togetherHint: 'A reading from each stream; a short stream may skip some days.',
  alternate: 'Taking turns',
  alternateHint: 'One stream a day; a longer stream gets more days.',
  split: 'A day ends at',
  splitChapter: 'Whole chapters',
  splitChapterHint: 'Chapters are split only when there are more days than chapters.',
  splitParagraph: 'Paragraphs',
  splitParagraphHint: 'Recommended for short daily readings.',
  splitVerse: 'Single verses',
  splitVerseHint: 'The finest split, for example, for Proverbs.',
  preview: 'Preview',
  previewSummary: (d, m) => `${d} ${d === 1 ? 'day' : 'days'} · about ${m} min a day`,
  previewDay: (d, r) => `Day ${d}: ${r}`,
  previewMore: (d) => `… and ${d} more ${d === 1 ? 'day' : 'days'}`,
  noteFewerDays: (d) => `There is only enough to read for ${d} ${d === 1 ? 'day' : 'days'}.`,
  noteSplitChapters: 'There are more days than chapters, so some chapters are split.',
  problem: {
    nothingPicked: 'Choose something to read first.',
    badDays: 'Enter a number of days.',
    badDate: 'Choose a date from today on.',
    badPerDay: 'Enter how many chapters a day.',
    empty_scope: 'Choose something to read first.',
    invalid_range: 'The passage range is not valid.',
    invalid_pace: 'Check the length: no reading day fits it.',
    too_many_days: 'That would take too many days.',
    too_many_readings: 'That would make too many readings in a day.',
  },
  back: 'Back',
  next: 'Next',
  build: 'Build plan',
};

export interface ReadingPlanGuidedBuilderProps {
  value: GuidedChoices;
  onChange: (value: GuidedChoices) => void;
  step: GuidedStep;
  onStep: (step: GuidedStep) => void;
  /** Back from step 1. */
  onBack: () => void;
  /** Step 3's "Build plan": the days, ready for the editor. */
  onBuild: (days: ReadingPlans.PlanDay[]) => void;
  /** Today, YYYY-MM-DD (start of a "finish by" plan). */
  today: string;
  bookName?: (book: number) => string;
  weekdayNames?: string[];
  firstWeekday?: 0 | 1;
  labels?: Partial<ReadingPlanGuidedBuilderLabels>;
  dir?: 'ltr' | 'rtl';
}

const OT = Array.from({ length: 39 }, (_, i) => i + 1);
const NT = Array.from({ length: 27 }, (_, i) => i + 40);
const PREVIEW_DAYS = 5;
const defaultBookName = (b: number) => getBookName(b);

export function ReadingPlanGuidedBuilder(props: ReadingPlanGuidedBuilderProps) {
  const { value: c, onChange, step, onStep, onBack, onBuild, today, bookName = defaultBookName, weekdayNames, firstWeekday, labels, dir } = props;
  const L = { ...DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS, ...labels, groupNames: { ...DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS.groupNames, ...labels?.groupNames }, problem: { ...DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS.problem, ...labels?.problem } };
  const uid = useId();
  const set = (patch: Partial<GuidedChoices>) => onChange({ ...c, ...patch });
  const pickName = (p: PickItem) => (p.kind === 'group' ? L.groupNames[p.key] : bookName(p.book));
  const isPicked = (p: PickItem) => c.picks.some((x) => samePick(x, p));
  const toggle = (p: PickItem) => {
    const picks = togglePick(c.picks, p);
    // "In the order chosen" means nothing with fewer than two picks.
    onChange({ ...c, picks, order: c.order === 'as-picked' && picks.length < 2 ? 'canonical' : c.order });
  };

  const result = useMemo(() => (step === 1 ? null : buildGuidedPlan(c, today)), [c, today, step]);
  const books = useMemo(() => {
    const all = new Set<number>();
    for (const s of streamsOf({ ...c, streams: 'one' }).streams) for (const b of s.books) all.add(b);
    return [...all];
  }, [c]);
  const several = severalStreams(c.picks, c.manual);
  const fmt = (r: ReadingPlans.Reading) => ReadingPlans.formatReading(r, bookName);

  const chip = (p: PickItem, key: string) => (
    <button key={key} type="button" className="kth-rp-builder__chip" aria-pressed={isPicked(p)} disabled={c.manual}
      onClick={() => toggle(p)}>{pickName(p)}</button>
  );
  /** A single book: shown chosen when any pick covers it; changing it switches to single-book mode. */
  const bookChip = (b: number) => (
    <button key={`b${b}`} type="button" className="kth-rp-builder__chip" aria-pressed={books.includes(b)}
      onClick={() => onChange(toggleBook(c, b))}>{bookName(b)}</button>
  );

  const titles: Record<GuidedStep, string> = { 1: L.stepWhat, 2: L.stepLength, 3: L.stepDivide };
  const problemText = result && !result.ok ? L.problem[result.problem] : null;
  const canNext = step === 1 ? c.picks.length > 0 : !!result?.ok;

  let body: ReactNode;
  if (step === 1) {
    body = (
      <>
        <section className="kth-rp-builder__group" aria-labelledby={`${uid}-groups`}>
          <h4 id={`${uid}-groups`} className="kth-rp-builder__label">{L.groups}</h4>
          <div className="kth-rp-builder__chips">{PLAN_GROUPS.map((g) => chip({ kind: 'group', key: g.key }, g.key))}</div>
          {c.manual ? (
            <p className="kth-rp-builder__manual">
              <span>{L.manualNote}</span>
              <button type="button" className="kth-link" onClick={() => onChange({ ...c, picks: [], manual: false })}>{L.startOver}</button>
            </p>
          ) : null}
        </section>
        <details className="kth-rp-builder__books" open={c.manual || undefined}>
          <summary>{L.booksShow}</summary>
          <p className="kth-rp-builder__muted">{L.booksHint}</p>
          <div className="kth-rp-builder__book-list">
            <h4 className="kth-rp-builder__label">{L.oldTestament}</h4>
            <div className="kth-rp-builder__chips" role="group" aria-label={`${L.books}: ${L.oldTestament}`}>{OT.map(bookChip)}</div>
            <h4 className="kth-rp-builder__label">{L.newTestament}</h4>
            <div className="kth-rp-builder__chips" role="group" aria-label={`${L.books}: ${L.newTestament}`}>{NT.map(bookChip)}</div>
          </div>
        </details>
        <section className="kth-rp-builder__picked" aria-label={L.picked} aria-live="polite">
          <span className="kth-rp-builder__label">{L.picked}</span>
          {c.picks.length === 0 ? <p className="kth-rp-builder__muted">{L.pickedNone}</p> : (
            <>
              {c.manual ? (
                <p className="kth-rp-builder__spans">{ReadingPlans.mergeRanges(booksToScope(books)).map((r) => formatPassage(r, bookName)).join(', ')}</p>
              ) : (
                <ul className="kth-rp-builder__picks">
                  {c.picks.map((p) => (
                    <li key={p.kind === 'group' ? p.key : `b${p.book}`} className="kth-rp-builder__pick">
                      {pickName(p)}
                      <button type="button" className="kth-rp-builder__remove" aria-label={L.removePick(pickName(p))} onClick={() => toggle(p)}>{'×'}</button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="kth-rp-builder__muted">{L.pickedSummary(books.length, chapterTotal(books))}</p>
            </>
          )}
        </section>
        {c.picks.length > 0 ? (
          <fieldset className="kth-fieldset kth-rp-builder__fieldset">
            <legend>{L.order}</legend>
            <div className="kth-rp-builder__choices">
              {c.picks.length > 1 ? <Radio name={`${uid}-order`} checked={c.order === 'as-picked'} onChange={() => set({ order: 'as-picked' })} label={L.orderAsPicked} /> : null}
              <Radio name={`${uid}-order`} checked={c.order === 'canonical'} onChange={() => set({ order: 'canonical' })} label={L.orderCanonical} />
              <Radio name={`${uid}-order`} checked={c.order === 'chronological'} onChange={() => set({ order: 'chronological' })} label={L.orderChronological} />
            </div>
          </fieldset>
        ) : null}
      </>
    );
  } else if (step === 2) {
    body = (
      <fieldset className="kth-fieldset kth-rp-builder__fieldset">
        <legend className="kth-visually-hidden">{L.stepLength}</legend>
        <div className="kth-rp-builder__options">
          <div className="kth-rp-builder__option">
            <Radio name={`${uid}-len`} checked={c.length === 'days'} onChange={() => set({ length: 'days' })} label={L.lengthDays} />
            {c.length === 'days' ? (
              <span className="kth-rp-builder__inline">
                <input type="number" min={1} step={1} className="kth-input kth-rp-builder__number" aria-label={L.lengthDays}
                  aria-invalid={result?.ok === false && result.problem === 'badDays' ? true : undefined}
                  value={c.days} onChange={(e) => set({ days: e.currentTarget.value })} />
                {L.lengthDaysUnit}
              </span>
            ) : null}
          </div>
          <div className="kth-rp-builder__option">
            <Radio name={`${uid}-len`} checked={c.length === 'endDate'} onChange={() => set({ length: 'endDate' })} label={L.lengthEndDate} />
            {c.length === 'endDate' ? (
              <div className="kth-rp-builder__nested">
                <input type="date" className="kth-input kth-rp-builder__date" aria-label={L.lengthEndDate} min={today}
                  aria-invalid={result?.ok === false && result.problem === 'badDate' ? true : undefined}
                  value={c.endDate} onChange={(e) => set({ endDate: e.currentTarget.value })} />
                <WeekdayPicker value={c.weekdays} onChange={(weekdays) => set({ weekdays })} legend={L.lengthWeekdays}
                  weekdayNames={weekdayNames} firstDay={firstWeekday} dir={dir} />
                <p className="kth-rp-builder__muted">{L.lengthWeekdaysHint}</p>
              </div>
            ) : null}
          </div>
          <div className="kth-rp-builder__option">
            <Radio name={`${uid}-len`} checked={c.length === 'perDay'} onChange={() => set({ length: 'perDay' })} label={L.lengthPerDay} />
            {c.length === 'perDay' ? (
              <span className="kth-rp-builder__inline">
                <input type="number" min={1} step={1} className="kth-input kth-rp-builder__number" aria-label={L.lengthPerDayUnit}
                  aria-invalid={result?.ok === false && result.problem === 'badPerDay' ? true : undefined}
                  value={c.perDay} onChange={(e) => set({ perDay: e.currentTarget.value })} />
                {L.lengthPerDayUnit}
              </span>
            ) : null}
          </div>
        </div>
      </fieldset>
    );
  } else {
    body = (
      <>
        {several ? (
          <fieldset className="kth-fieldset kth-rp-builder__fieldset">
            <legend>{L.streams}</legend>
            <div className="kth-rp-builder__options">
              <Radio name={`${uid}-streams`} checked={c.streams === 'one'} onChange={() => set({ streams: 'one' })} label={L.streamsOne} />
              <Radio name={`${uid}-streams`} checked={c.streams === 'several'} onChange={() => set({ streams: 'several' })}
                label={L.streamsSeveral(several.streams.map((s) => s.picks.map(pickName).join(', ')).join(' · '))} />
              {c.streams === 'several' ? (
                <div className="kth-rp-builder__nested">
                  <Radio name={`${uid}-mode`} checked={c.trackMode === 'together'} onChange={() => set({ trackMode: 'together' })} label={L.together} hint={L.togetherHint} />
                  <Radio name={`${uid}-mode`} checked={c.trackMode === 'alternate'} onChange={() => set({ trackMode: 'alternate' })} label={L.alternate} hint={L.alternateHint} />
                </div>
              ) : null}
            </div>
          </fieldset>
        ) : null}
        <fieldset className="kth-fieldset kth-rp-builder__fieldset">
          <legend>{L.split}</legend>
          <div className="kth-rp-builder__options">
            <Radio name={`${uid}-split`} checked={c.split === 'chapter'} onChange={() => set({ split: 'chapter' })} label={L.splitChapter} hint={L.splitChapterHint} />
            <Radio name={`${uid}-split`} checked={c.split === 'paragraph'} onChange={() => set({ split: 'paragraph' })} label={L.splitParagraph} hint={L.splitParagraphHint} />
            <Radio name={`${uid}-split`} checked={c.split === 'verse'} onChange={() => set({ split: 'verse' })} label={L.splitVerse} hint={L.splitVerseHint} />
          </div>
        </fieldset>
      </>
    );
  }

  const showChapterNote = step === 3 && result?.ok && c.split === 'chapter' && result.days.some((d) => d.readings.some((r) => !ReadingPlans.isWholeChapters(r)));
  const showFewer = result?.ok && result.asked !== null && result.days.length < result.asked;

  return (
    <div className="kth-rp-builder" dir={dir} data-step={step}>
      <header className="kth-rp-builder__head">
        <span className="kth-rp-builder__step">{L.stepOf(step, 4)}</span>
        <h3 className="kth-rp-builder__title">{titles[step]}</h3>
      </header>

      {body}

      {step > 1 ? (
        <section className="kth-rp-builder__preview" aria-label={L.preview} aria-live="polite">
          {result?.ok ? (
            <>
              <p className="kth-rp-builder__summary">{L.previewSummary(result.days.length, result.avgMinutes)}</p>
              {step === 3 ? (
                <ol className="kth-rp-builder__days">
                  {result.days.slice(0, PREVIEW_DAYS).map((d, i) => <li key={i}>{L.previewDay(i + 1, d.readings.map(fmt).join('; '))}</li>)}
                  {result.days.length > PREVIEW_DAYS ? <li className="kth-rp-builder__muted">{L.previewMore(result.days.length - PREVIEW_DAYS)}</li> : null}
                </ol>
              ) : null}
              {showFewer ? <p className="kth-rp-builder__muted">{L.noteFewerDays(result.days.length)}</p> : null}
              {showChapterNote ? <p className="kth-rp-builder__muted">{L.noteSplitChapters}</p> : null}
            </>
          ) : <p className="kth-rp-builder__problem" role="status">{problemText}</p>}
        </section>
      ) : null}

      <div className="kth-rp-builder__actions">
        <button type="button" className="kth-btn" onClick={() => (step === 1 ? onBack() : onStep((step - 1) as GuidedStep))}>{L.back}</button>
        {step < 3 ? (
          <button type="button" className="kth-btn kth-btn--primary" disabled={!canNext} onClick={() => onStep((step + 1) as GuidedStep)}>{L.next}</button>
        ) : (
          <button type="button" className="kth-btn kth-btn--primary" disabled={!canNext}
            onClick={() => { if (result?.ok) onBuild(result.days); }}>{L.build}</button>
        )}
      </div>
    </div>
  );
}

