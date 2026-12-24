/**
 * ReadingPlanDayEditor: a plan as an editable list of days. Each day shows its passages as removable chips and an
 * add-passage control; days can be moved or deleted. Controlled: every change goes out through `onChange` as a new
 * array. Only one day at a time shows the real reference input (the others show a small "+ Add passage" link), which
 * keeps a 365-day list light.
 */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ReadingPlans, getBookName } from '@bible/core/browser';
import { PassagePicker } from './PassagePicker';
import { RowTools, moveItem, useRowDrag } from './rowTools';

export interface ReadingPlanDayEditorLabels {
  list: string;
  day: (day: number) => string;
  addPassage: (day: number) => string;
  addPassageButton: string;
  addPassagePlaceholder: string;
  addPassageSuggestions: string;
  addPassageInvalid: string;
  addPassageCount: string;
  removePassage: (passage: string, day: number) => string;
  moveUp: (day: number) => string;
  moveDown: (day: number) => string;
  removeDay: (day: number) => string;
  dragToReorder: string;
  insertDay: (afterDay: number) => string;
  addDay: string;
  emptyDay: string;
  empty: string;
}

export const DEFAULT_READING_PLAN_DAY_EDITOR_LABELS: ReadingPlanDayEditorLabels = {
  list: 'Days of the plan',
  day: (d) => `Day ${d}`,
  addPassage: (d) => `Add a passage to day ${d}`,
  addPassageButton: 'Add passage',
  addPassagePlaceholder: 'Add passages, e.g. Genesis 1-3; John',
  addPassageSuggestions: 'Suggestions',
  addPassageInvalid: 'That is not a passage. Try John, John 1-3 or John 3:16-18.',
  addPassageCount: '{count} suggestions',
  removePassage: (p, d) => `Remove ${p} from day ${d}`,
  moveUp: (d) => `Move day ${d} up`,
  moveDown: (d) => `Move day ${d} down`,
  removeDay: (d) => `Delete day ${d}`,
  dragToReorder: 'Drag to reorder',
  insertDay: (d) => `Add a day after day ${d}`,
  addDay: 'Add day',
  emptyDay: 'No passages yet',
  empty: 'No days yet. Add a day, or fill the plan automatically.',
};

export interface ReadingPlanDayEditorProps {
  days: ReadingPlans.PlanDay[];
  onChange: (days: ReadingPlans.PlanDay[]) => void;
  locale?: string;
  bookName?: (book: number) => string;
  labels?: Partial<ReadingPlanDayEditorLabels>;
  dir?: 'ltr' | 'rtl';
}

const defaultBookName = (b: number) => getBookName(b);

export function ReadingPlanDayEditor({ days, onChange, locale, bookName = defaultBookName, labels, dir }: ReadingPlanDayEditorProps) {
  const L = { ...DEFAULT_READING_PLAN_DAY_EDITOR_LABELS, ...labels };
  const uid = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(() => {
    const i = days.findIndex((d) => d.readings.length === 0);
    return i === -1 ? null : i;
  });
  const [text, setText] = useState('');
  const [focusTick, setFocusTick] = useState(0);
  const pickerId = (i: number) => `${uid}-d${i}`;

  useLayoutEffect(() => {
    if (focusTick === 0 || active === null) return;
    const el = rootRef.current?.querySelector<HTMLInputElement>('input[role="combobox"]');
    el?.focus();
  }, [focusTick, active]);

  const activate = (i: number) => {
    setActive(i);
    setText('');
    setFocusTick((n) => n + 1);
  };
  const fmt = (r: ReadingPlans.Reading) => ReadingPlans.formatReading(r, bookName);

  const addPassages = (i: number, ranges: ReadingPlans.ScopeRange[]) => {
    // A reading never crosses a book, so a span of books becomes one reading per book.
    const added = ranges.flatMap((r) => ReadingPlans.splitByBook(r)).map(({ start, end }) => ({ start, end }));
    onChange(days.map((d, j) => (j === i ? { ...d, readings: [...d.readings, ...added] } : d)));
    setText('');
  };
  const removePassage = (i: number, k: number) => {
    onChange(days.map((d, j) => (j === i ? { ...d, readings: d.readings.filter((_, m) => m !== k) } : d)));
  };
  const moveTo = (from: number, to: number) => {
    onChange(moveItem(days, from, to));
    // The open input follows its day.
    if (active !== null) setActive(moveItem(days.map((_, k) => k), from, to).indexOf(active));
  };
  const drag = useRowDrag(moveTo, L.dragToReorder);
  const removeDay = (i: number) => {
    onChange(days.filter((_, j) => j !== i));
    setActive(null);
  };
  /** Add an empty day at index `at` and open its input. */
  const insertDay = (at: number) => {
    onChange([...days.slice(0, at), { readings: [] }, ...days.slice(at)]);
    activate(at);
  };

  return (
    <div className="kth-rp-days-wrap" dir={dir} ref={rootRef}>
      {days.length === 0 ? <p className="kth-rp-days__empty">{L.empty}</p> : (
        <ol className="kth-rp-days" aria-label={L.list}>
          {days.map((d, i) => {
            const n = i + 1;
            return (
              <li key={i} className="kth-rp-days__day" {...drag.rowProps(i)}>
                {drag.handle(i)}
                <span className="kth-rp-days__label">{L.day(n)}</span>
                <div className="kth-rp-days__passages">
                  {d.readings.length === 0 ? <span className="kth-rp-days__empty">{L.emptyDay}</span> : null}
                  {d.readings.map((r, k) => {
                    const name = fmt(r);
                    return (
                      <span key={k} className="kth-rp-days__chip">
                        {name}
                        <button type="button" className="kth-rp-days__chip-remove" aria-label={L.removePassage(name, n)} title={L.removePassage(name, n)}
                          onClick={() => removePassage(i, k)}>
                          <span aria-hidden="true">×</span>
                        </button>
                      </span>
                    );
                  })}
                  <div className="kth-rp-days__add">
                    {active === i ? (
                      <PassagePicker
                        key={i}
                        id={pickerId(i)}
                        locale={locale}
                        dir={dir}
                        value={text}
                        onInputChange={setText}
                        bookName={bookName}
                        labels={{
                          label: L.addPassage(n), placeholder: L.addPassagePlaceholder, suggestions: L.addPassageSuggestions,
                          invalid: L.addPassageInvalid, count: L.addPassageCount,
                        }}
                        onPassages={(ranges) => addPassages(i, ranges)}
                      />
                    ) : (
                      <button type="button" className="kth-link" aria-label={L.addPassage(n)} onClick={() => activate(i)}>
                        {`+ ${L.addPassageButton}`}
                      </button>
                    )}
                  </div>
                </div>
                <RowTools labels={{ up: L.moveUp(n), down: L.moveDown(n), insert: L.insertDay(n), remove: L.removeDay(n) }} first={i === 0} last={i === days.length - 1}
                  onUp={() => moveTo(i, i - 1)} onDown={() => moveTo(i, i + 1)} onInsert={() => insertDay(n)} onRemove={() => removeDay(i)} />
              </li>
            );
          })}
        </ol>
      )}
      <div className="kth-rp-days__footer">
        <button type="button" className="kth-btn" onClick={() => insertDay(days.length)}>{`+ ${L.addDay}`}</button>
      </div>
    </div>
  );
}
