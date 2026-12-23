/**
 * ReadingPlanDayListInput: "Type my own list" (task 0281, round 3). One text box, one line per day; a line may hold
 * several passages separated by semicolons. A live preview numbers the days and marks each line it cannot read,
 * naming the piece; the text is never changed, so nothing is lost. Continue hands the days to the editor (an empty
 * box gives one blank day to fill in there, one day at a time). Controlled: the text lives in the parent.
 */
import { useId, useMemo, useRef, useState } from 'react';
import { Popover } from '../Popover';
import { ReadingPlans, getBookName } from '@bible/core/browser';
import { dayLinesToDays, formatPassage, parseDayLines } from './passageList';

export interface ReadingPlanDayListInputLabels {
  title: string;
  intro: string;
  example: string;
  exampleTitle: string;
  exampleOne: string;
  exampleThree: string;
  exampleNote: string;
  field: string;
  placeholder: string;
  preview: string;
  previewEmpty: string;
  day: (day: number) => string;
  badLine: (line: number, piece: string) => string;
  summary: (days: number) => string;
  needsFixing: (lines: number) => string;
  tooMany: (max: number) => string;
  back: string;
  next: string;
}

export const DEFAULT_READING_PLAN_DAY_LIST_INPUT_LABELS: ReadingPlanDayListInputLabels = {
  title: 'Type your list',
  intro: 'One line is one day. Put several passages on a line with semicolons between them.',
  example: 'See an example',
  exampleTitle: 'Example',
  exampleOne: 'A day with one passage',
  exampleThree: 'A day with three passages',
  exampleNote: 'A semicolon at the end of a line does no harm, and blank lines are skipped.',
  field: 'Passages, one day per line',
  placeholder: 'Genesis 1-3; Matthew 1\nGenesis 4-6; Matthew 2\nPsalm 23',
  preview: 'Preview',
  previewEmpty: 'The days appear here as you type. Leave the box empty to add days one at a time instead.',
  day: (d) => `Day ${d}`,
  badLine: (l, p) => `Line ${l}: “${p}” is not a passage`,
  summary: (d) => `${d} ${d === 1 ? 'day' : 'days'}`,
  needsFixing: (n) => `${n} ${n === 1 ? 'line needs' : 'lines need'} fixing before you continue.`,
  tooMany: (m) => `A plan can have at most ${m} days.`,
  back: 'Back',
  next: 'Next',
};

export interface ReadingPlanDayListInputProps {
  value: string;
  onChange: (text: string) => void;
  onBack: () => void;
  /** The days (one blank day when the box is empty). */
  onNext: (days: ReadingPlans.PlanDay[]) => void;
  /** Language for book names typed (English is always understood too). */
  locale?: string;
  bookName?: (book: number) => string;
  labels?: Partial<ReadingPlanDayListInputLabels>;
  dir?: 'ltr' | 'rtl';
}

const defaultBookName = (b: number) => getBookName(b);

export function ReadingPlanDayListInput({ value, onChange, onBack, onNext, locale = 'en', bookName = defaultBookName, labels, dir }: ReadingPlanDayListInputProps) {
  const L = { ...DEFAULT_READING_PLAN_DAY_LIST_INPUT_LABELS, ...labels };
  const uid = useId();
  const lines = useMemo(() => parseDayLines(value, locale), [value, locale]);
  const bad = lines.filter((l) => !l.ok).length;
  const days = lines.length - bad;
  const tooMany = days > ReadingPlans.MAX_PLAN_DAYS;
  const blocked = bad > 0 || tooMany;

  const next = () => {
    if (blocked) return;
    onNext(days > 0 ? dayLinesToDays(lines) : [{ readings: [] }]);
  };

  const [helpOpen, setHelpOpen] = useState(false);
  const helpRef = useRef<HTMLButtonElement>(null);

  let dayNo = 0;
  return (
    <div className="kth-rp-builder" dir={dir}>
      <header className="kth-rp-builder__head">
        <h3 className="kth-rp-builder__title">{L.title}</h3>
        <p className="kth-rp-builder__muted">
          {L.intro}{' '}
          <button ref={helpRef} type="button" className="kth-link" aria-haspopup="dialog" aria-expanded={helpOpen}
            onClick={() => setHelpOpen(!helpOpen)}>{L.example}</button>
        </p>
      </header>
      <Popover open={helpOpen} anchor={helpOpen && helpRef.current ? helpRef.current.getBoundingClientRect() : null}
        onClose={() => setHelpOpen(false)} insideRefs={[helpRef]} role="dialog" label={L.exampleTitle} width={360} dir={dir}
        className="kth-rp-list__help">
        <h4 className="kth-rp-builder__label">{L.exampleTitle}</h4>
        <dl className="kth-rp-list__example">
          <dt>{L.exampleOne}</dt>
          <dd><code>Psalm 23</code></dd>
          <dt>{L.exampleThree}</dt>
          <dd><code>Genesis 1-2; Psalm 1; Matthew 1</code></dd>
        </dl>
        <p className="kth-rp-builder__muted">{L.exampleNote}</p>
      </Popover>
      <div className="kth-rp-list">
        <div className="kth-field kth-rp-list__field">
          <label htmlFor={`${uid}-text`}>{L.field}</label>
          <textarea id={`${uid}-text`} className="kth-input kth-rp-list__text" rows={12}
            placeholder={L.placeholder} value={value} aria-invalid={bad > 0 ? true : undefined}
            aria-describedby={`${uid}-status`} onChange={(e) => onChange(e.currentTarget.value)} />
        </div>
        <section className="kth-rp-builder__preview kth-rp-list__preview" aria-label={L.preview}>
          {lines.length === 0 ? <p className="kth-rp-builder__muted">{L.previewEmpty}</p> : (
            <ol className="kth-rp-list__days">
              {lines.map((l) => {
                if (!l.ok) {
                  return <li key={l.line} className="kth-rp-list__bad" data-line={l.line}>{L.badLine(l.line, l.bad)}</li>;
                }
                dayNo++;
                return (
                  <li key={l.line} className="kth-rp-list__day">
                    <span className="kth-rp-list__num">{L.day(dayNo)}</span>
                    <span>{l.ranges.map((r) => formatPassage(r, bookName)).join('; ')}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
      <p id={`${uid}-status`} className={blocked ? 'kth-rp-builder__problem' : 'kth-rp-builder__summary'} role="status">
        {bad > 0 ? L.needsFixing(bad) : tooMany ? L.tooMany(ReadingPlans.MAX_PLAN_DAYS) : days > 0 ? L.summary(days) : null}
      </p>
      <div className="kth-rp-builder__actions">
        <button type="button" className="kth-btn" onClick={onBack}>{L.back}</button>
        <button type="button" className="kth-btn kth-btn--primary" disabled={blocked} onClick={next}>{L.next}</button>
      </div>
    </div>
  );
}
