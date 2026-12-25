import { useEffect, useState } from 'react';
import type { QuizPractice } from '@bible/core/browser';
import { Dialog } from '../../Dialog';
import { cx, fillLabel } from './labels';
import type { PracticeLabels } from './labels';

export interface LocationValue {
  book: number;
  /** Passage keys; [] = the whole book. */
  selection: string[];
}

export interface LocationDialogProps {
  open: boolean;
  /** Where it opens: the book list ("Bible") or the book's passages. */
  level: 'books' | 'passages';
  value: LocationValue;
  loadBooks: () => Promise<QuizPractice.PracticeBookEntry[]>;
  loadPassages: (book: number) => Promise<QuizPractice.PracticePassageEntry[]>;
  /** The stored selection of another book, when the user switches to it. */
  selectionFor: (book: number) => string[];
  bookTitle: (book: number) => string;
  onCancel: () => void;
  onDone: (v: LocationValue) => void;
  labels: PracticeLabels;
}

/** "Where to practice": a folder view. Bible lists the books; a book lists its passages (multi-select, with progress). */
export function LocationDialog(props: LocationDialogProps) {
  const { open, value, loadBooks, loadPassages, selectionFor, bookTitle, onCancel, onDone, labels } = props;
  const [level, setLevel] = useState(props.level);
  const [book, setBook] = useState(value.book);
  const [sel, setSel] = useState<string[]>(value.selection);
  const [books, setBooks] = useState<QuizPractice.PracticeBookEntry[] | null>(null);
  const [passages, setPassages] = useState<{ book: number; list: QuizPractice.PracticePassageEntry[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLevel(props.level);
    setBook(value.book);
    setSel(value.selection);
  }, [open]); // only when it opens

  useEffect(() => {
    if (!open || level !== 'books') return undefined;
    let live = true;
    loadBooks().then((b) => { if (live) setBooks(b); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [open, level, loadBooks]);

  useEffect(() => {
    if (!open || level !== 'passages') return undefined;
    let live = true;
    setFailed(false);
    loadPassages(book).then((list) => { if (live) setPassages({ book, list }); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [open, level, book, loadPassages]);

  const list = passages && passages.book === book ? passages.list : null;
  const openBook = (b: number) => {
    if (b !== book) { setBook(b); setSel(selectionFor(b)); }
    setLevel('passages');
  };
  const toggle = (key: string) => {
    if (!list) return;
    const on = sel.includes(key);
    setSel(list.map((p) => p.key).filter((k) => (k === key ? !on : sel.includes(k))));
  };
  const done = () => {
    const all = list && sel.length === list.length;
    onDone({ book, selection: all ? [] : sel });
  };
  const path = level === 'books' ? [labels.bible] : [labels.bible, bookTitle(book)];

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={labels.whereTitle}
      labels={{ close: labels.close }}
      showClose={false}
      size="md"
      footer={(
        <>
          <button type="button" className="kth-btn" onClick={onCancel}>{labels.cancel}</button>
          <button type="button" className="kth-btn kth-btn--primary" onClick={done}>{labels.done}</button>
        </>
      )}
    >
      <div className="kth-practice__dialog-body">
        <nav aria-label={labels.folder} className="kth-practice__crumbs">
          <ol className="kth-practice__crumb-list">
            {path.map((text, i) => (
              <li key={i} className="kth-practice__crumb">
                {i > 0 && <span className="kth-practice__crumb-sep" aria-hidden="true">›</span>}
                <button
                  type="button"
                  className="kth-practice__crumb-btn"
                  aria-current={i === path.length - 1 ? 'location' : undefined}
                  onClick={() => setLevel(i === 0 ? 'books' : 'passages')}
                >
                  {text}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        {failed && <p className="kth-practice__error" role="alert">{labels.error}</p>}
        {level === 'books' && (
          books ? (
            <ul className="kth-practice__rows">
              {books.map((b) => (
                <li key={b.book}>
                  <button type="button" className={cx('kth-practice__row', b.book === book && 'kth-practice__row--current')} onClick={() => openBook(b.book)}>
                    <span className="kth-practice__row-main">{b.name}</span>
                    {b.started > 0 && <span className="kth-practice__row-note">{fillLabel(labels.bookComplete, { n: b.complete, total: b.passages })}</span>}
                    <span className="kth-practice__row-note" aria-hidden="true">›</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : !failed && <p className="kth-practice__muted" role="status">{labels.loading}</p>
        )}
        {level === 'passages' && (
          <>
            <div className="kth-practice__passages-head">
              <strong id="kth-practice-passages">{labels.passages}</strong>
              <div className="kth-practice__passages-actions">
                <button type="button" className="kth-btn kth-practice__toggle-btn" aria-pressed={sel.length === 0} onClick={() => setSel([])}>{labels.wholeBook}</button>
                <button type="button" className="kth-btn" disabled={!list} onClick={() => list && setSel(list.filter((p) => !p.complete).map((p) => p.key))}>
                  {labels.notComplete}
                </button>
              </div>
            </div>
            <p className="kth-practice__muted" role="status">
              {sel.length === 0 || (list && sel.length === list.length) ? labels.wholeBookNote : fillLabel(labels.selectedCount, { n: sel.length })}
            </p>
            {list ? (
              <ul className="kth-practice__rows kth-practice__rows--passages" aria-labelledby="kth-practice-passages">
                {list.map((p) => {
                  const on = sel.includes(p.key);
                  const n = p.passed.filter((a) => p.applicable.includes(a)).length;
                  const status = p.complete ? labels.complete : fillLabel(labels.passedOf, { n, total: p.applicable.length });
                  return (
                    <li key={p.key}>
                      <button type="button" aria-pressed={on} className={cx('kth-practice__row', on && 'kth-practice__row--on')} onClick={() => toggle(p.key)}>
                        <span className="kth-practice__mark" aria-hidden="true">{on ? '✓' : ''}</span>
                        <strong className="kth-practice__row-ref">{p.ref}</strong>
                        <span className="kth-practice__row-main">{p.title ?? p.text ?? ''}</span>
                        <span
                          className={cx('kth-practice__swatch', p.complete ? 'kth-practice__swatch--complete' : n > 0 && 'kth-practice__swatch--started')}
                          aria-hidden="true"
                        />
                        <span className="kth-practice__row-status">{status}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : !failed && <p className="kth-practice__muted" role="status">{labels.loading}</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
