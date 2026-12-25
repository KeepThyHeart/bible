import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { QuizPractice } from '@bible/core/browser';
import { BlanksQuestion } from './BlanksQuestion';
import { fillLabel, mergePracticeLabels } from './labels';
import type { PracticeLabels } from './labels';
import { LocationDialog } from './LocationDialog';
import type { LocationValue } from './LocationDialog';
import { OddQuestion } from './OddQuestion';
import { OrderQuestion } from './OrderQuestion';
import { PracticeTopBar } from './PracticeTopBar';
import { StudyDialog } from './StudyDialog';
import { TypesDialog } from './TypesDialog';
import type { TypesValue } from './TypesDialog';

export interface PracticePanelProps {
  service: QuizPractice.PracticeService;
  /** The Bible version to practise in ('' = none open). */
  translation: string;
  /** The reader's current book: practice follows it until the user picks a book. */
  currentBook?: number;
  /** Fixed seed (tests, demos); default: random. */
  seed?: number;
  /** Rendered above the question; `total` is the share (0..1) of the book's passage activities passed. */
  notice?: (ctx: { total: number }) => ReactNode;
  labels?: Partial<PracticeLabels>;
  className?: string;
}

type Dialogs = { kind: 'none' } | { kind: 'location'; level: 'books' | 'passages' } | { kind: 'types' } | { kind: 'study'; rows: QuizPractice.StudyRow[] };
type Phase = { kind: 'loading' } | { kind: 'failed'; message?: string } | { kind: 'ready'; session: QuizPractice.PracticeSession };

const sameList = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Quiz > Practice (round 3): opens straight into a question. The top bar holds the location breadcrumb and the
 * question types; pop-ups pick passages and types and show study material. Every pop-up closes with Escape.
 */
export function PracticePanel({ service, translation, currentBook, seed, notice, labels, className }: PracticePanelProps) {
  const l = mergePracticeLabels(labels);
  const [settings, setSettings] = useState<QuizPractice.PracticeSettings | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [dialog, setDialog] = useState<Dialogs>({ kind: 'none' });
  const [, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const [itemNo, setItemNo] = useState(0);
  const sessionRef = useRef<QuizPractice.PracticeSession | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    // Packs first: they decide which practice book (and selection) a Bible book maps to.
    Promise.all([service.refreshPacks(), service.loadSettings()]).then(
      ([, s]) => { if (live) setSettings(s); },
      () => { if (live) setSettings({ ...QuizPractice.DEFAULT_SETTINGS }); },
    );
    return () => { live = false; };
  }, [service]);

  const book = settings?.book ?? (currentBook && currentBook >= 1 && currentBook <= 66 ? currentBook : 1);

  // (Re)open the session when the book, selection, types or Bible change.
  useEffect(() => {
    if (!settings) return undefined;
    if (!translation) { setPhase({ kind: 'failed', message: l.noBible }); return undefined; }
    let live = true;
    setPhase({ kind: 'loading' });
    const id = service.bookFor(book).id;
    const flushOld = sessionRef.current;
    if (flushOld) void flushOld.flush().catch(() => undefined);
    service.open({
      book, translation,
      selection: settings.selection[id] ?? [],
      activities: settings.auto ? QuizPractice.ACTIVITY_IDS : settings.activities,
      levels: settings.auto ? QuizPractice.DETAIL_LEVELS : settings.levels,
      difficulty: settings.difficulty?.[id] ?? QuizPractice.DEFAULT_DIFFICULTY,
      ...(seed !== undefined ? { seed } : {}),
    }).then((session) => {
      if (!live) return;
      sessionRef.current = session;
      session.next();
      setItemNo((n) => n + 1);
      setPhase({ kind: 'ready', session });
    }, (e: unknown) => { if (live) setPhase({ kind: 'failed', message: e instanceof Error ? e.message : undefined }); });
    return () => { live = false; };
  }, [service, settings, book, translation, seed, reload]); // labels are not a reason to reopen

  // Write passes when the page hides and when the panel goes away.
  useEffect(() => {
    const flush = () => { void sessionRef.current?.flush().catch(() => undefined); };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('visibilitychange', onHide); flush(); };
  }, []);

  const save = (next: QuizPractice.PracticeSettings) => {
    setSettings(next);
    void service.saveSettings(next).catch(() => undefined);
  };

  const session = phase.kind === 'ready' ? phase.session : null;
  const pb = session?.book ?? (settings ? service.bookFor(book) : null);
  const selection = pb && settings ? settings.selection[pb.id] ?? [] : [];
  const closeDialog = () => setDialog({ kind: 'none' });

  const onLocation = (v: LocationValue) => {
    closeDialog();
    if (!settings) return;
    const id = service.bookFor(v.book).id;
    const same = v.book === book && sameList(v.selection, settings.selection[id] ?? []) && settings.book !== undefined;
    if (same) return;
    save({ ...settings, book: v.book, selection: { ...settings.selection, [id]: v.selection } });
  };
  const onTypes = (v: TypesValue) => {
    closeDialog();
    if (!settings) return;
    const id = service.bookFor(book).id;
    const diff = settings.difficulty?.[id] ?? QuizPractice.DEFAULT_DIFFICULTY;
    const same = v.difficulty === diff && v.auto === settings.auto
      && (v.auto || (sameList(v.activities, settings.activities) && sameList(v.levels, settings.levels)));
    if (same) return;
    save({
      ...settings, auto: v.auto, ...(v.auto ? {} : { activities: v.activities, levels: v.levels }),
      difficulty: { ...settings.difficulty, [id]: v.difficulty },
    });
  };

  const next = (from: 'next' | 'skip' = 'next') => {
    advanced.current = from;
    session?.next();
    setItemNo((n) => n + 1);
  };

  // Keyboard and screen-reader users: after Next or Skip, the button they pressed is gone. Unless the new question
  // took focus itself, move it to the new prompt so they are not dropped at the top of the page.
  // Skipping again and again keeps focus on Skip.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  const advanced = useRef<false | 'next' | 'skip'>(false);
  useEffect(() => {
    const from = advanced.current;
    if (!from) return;
    advanced.current = false;
    const a = typeof document !== 'undefined' ? document.activeElement : null;
    if (a && a !== document.body) return;
    (from === 'skip' && skipRef.current ? skipRef.current : headingRef.current)?.focus({ preventScroll: true });
  }, [itemNo]);

  const run = session?.current ?? null;
  const total = (() => {
    if (!session) return 0;
    let n = 0;
    let of = 0;
    for (const p of session.progress()) {
      const acts = QuizPractice.passageActivities(session.book, p.passage);
      of += acts.length;
      n += p.passed.filter((a) => acts.includes(a)).length;
    }
    return of ? n / of : 0;
  })();

  const prompt = (() => {
    if (!run) return '';
    const it = run.item;
    if (it.activity === 'odd') return l.promptOdd;
    const scope = it.prompt.args.scope ?? '';
    if (it.activity === 'blanks') return fillLabel(l.promptBlanks, { scope });
    if (run.activity === 'order' && run.mode === 'gap') return fillLabel(l.promptGap, { scope });
    return fillLabel(it.level === 0 ? l.promptOrderBook : it.level === 1 ? l.promptOrderPassage : l.promptOrderVerse, { scope });
  })();

  let body: ReactNode;
  if (phase.kind === 'loading' || !settings) body = <p className="kth-practice__muted" role="status">{l.loading}</p>;
  else if (phase.kind === 'failed') {
    body = (
      <div className="kth-practice__failed">
        <p className="kth-practice__error" role="alert">{phase.message === l.noBible ? l.noBible : l.error}</p>
        {phase.message !== l.noBible && <button type="button" className="kth-btn" onClick={() => setReload((n) => n + 1)}>{l.retry}</button>}
      </div>
    );
  } else if (!run) {
    body = <p className="kth-practice__muted" role="status">{l.noItem}</p>;
  } else {
    const order = run.activity === 'order' ? run : null;
    const done = run.done;
    const canGap = !!order && order.item.cards.length > QuizPractice.GAP_ABOVE;
    const hasClues = !!order && session!.hasTitles && order.item.level < 2 && order.item.cards.some((c) => c.title);
    body = (
      <section className="kth-practice__question" key={itemNo} aria-labelledby="kth-practice-prompt">
        <h3 id="kth-practice-prompt" className="kth-practice__prompt" ref={headingRef} tabIndex={-1}>{prompt}</h3>
        {run.activity === 'order' && <OrderQuestion run={run} useTitles={session!.useTitles} labels={l} onChange={bump} onNext={() => next()} />}
        {run.activity === 'odd' && <OddQuestion run={run} labels={l} onChange={bump} />}
        {run.activity === 'blanks' && <BlanksQuestion run={run} labels={l} onChange={bump} />}
        <div className="kth-practice__bar">
          <button type="button" className="kth-link" onClick={() => setDialog({ kind: 'study', rows: session!.study() })}>{l.study}</button>
          <div className="kth-practice__bar-end">
            {canGap && (
              <button type="button" className="kth-btn" onClick={() => { session!.setOrderMode(order!.mode === 'gap' ? 'full' : 'gap'); bump(); }}>
                {order!.mode === 'gap' ? l.orderFromStart : l.fillGap}
              </button>
            )}
            {hasClues && (
              <button type="button" className="kth-btn" onClick={() => { session!.setUseTitles(!session!.useTitles); bump(); }}>
                {session!.useTitles ? l.useVerses : l.useTitles}
              </button>
            )}
            {!done && <button ref={skipRef} type="button" className="kth-btn" onClick={() => next('skip')}>{l.skip}</button>}
            {done && run.activity !== 'order' && <button type="button" className="kth-btn kth-btn--primary" onClick={() => next()} autoFocus>{l.next}</button>}
          </div>
        </div>
      </section>
    );
  }

  const bookTitle = (b: number) => service.bookFor(b).title;
  return (
    <div className={['kth-practice', className].filter(Boolean).join(' ')}>
      {settings && pb && (
        <PracticeTopBar
          bookTitle={pb.title}
          selection={QuizPractice.selectionLabel(pb, selection, (b) => service.bookFor(b).title)}
          auto={settings.auto}
          onBible={() => setDialog({ kind: 'location', level: 'books' })}
          onPassages={() => setDialog({ kind: 'location', level: 'passages' })}
          onTypes={() => setDialog({ kind: 'types' })}
          labels={l}
        />
      )}
      {notice?.({ total })}
      {body}
      {settings && (
        <>
          <LocationDialog
            open={dialog.kind === 'location'}
            level={dialog.kind === 'location' ? dialog.level : 'passages'}
            value={{ book, selection }}
            loadBooks={() => service.listBooks()}
            loadPassages={(b) => service.passages(b, translation || undefined)}
            selectionFor={(b) => settings.selection[service.bookFor(b).id] ?? []}
            bookTitle={bookTitle}
            onCancel={closeDialog}
            onDone={onLocation}
            labels={l}
          />
          <TypesDialog
            open={dialog.kind === 'types'}
            value={{
              auto: settings.auto, activities: settings.activities, levels: settings.levels,
              difficulty: (pb && settings.difficulty?.[pb.id]) ?? QuizPractice.DEFAULT_DIFFICULTY,
            }}
            onCancel={closeDialog}
            onDone={onTypes}
            labels={l}
          />
          <StudyDialog open={dialog.kind === 'study'} rows={dialog.kind === 'study' ? dialog.rows : []} onClose={closeDialog} labels={l} />
        </>
      )}
    </div>
  );
}
