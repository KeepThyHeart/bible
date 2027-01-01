import { useEffect, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { RichTextView } from '@bible/ui';
import { getLocalizedBookName } from '../../utils/bookNames';

/** Above this a passage is folded by chapter. */
export const LONG_PASSAGE = 80;

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; verses: Explore.ShownVerse[] };

/** The verses of some ranges, fetched when `active` turns true (and again after Try again). */
export function useVerses(ctl: Explore.ExploreController, ranges: readonly Explore.VerseRange[], active: boolean): { state: State; retry: () => void } {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const sig = ranges.map((r) => `${r.start}-${r.end}`).join(',');
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    setState({ kind: 'loading' });
    ctl.passage(ranges).then(
      (verses) => { if (live) setState({ kind: 'ready', verses }); },
      () => { if (live) setState({ kind: 'error' }); },
    );
    return () => { live = false; };
  }, [ctl, sig, active, attempt]);
  return { state, retry: () => setAttempt((n) => n + 1) };
}

const chapterOf = (id: number) => Math.floor((id % 1_000_000) / 1000);
const verseOf = (id: number) => id % 1000;

export function VerseList({ verses }: { verses: Explore.ShownVerse[] }) {
  return (
    <div class="explore-study__verses">
      {verses.map((v) => (
        <p key={v.id} class="explore-study__verse" data-verse={v.id}>
          <sup class="explore-study__num">{verseOf(v.id)}</sup>{' '}
          {v.rich ? <RichTextView runs={v.rich} /> : v.text}
        </p>
      ))}
    </div>
  );
}

/** A folded block: a button with a title and reference, its body when open. */
export function Fold({ title, sub, open, onToggle, id, children }: { title: string; sub?: string; open: boolean; onToggle: () => void; id: string; children?: preact.ComponentChildren }) {
  return (
    <section class={`explore-fold${open ? ' explore-fold--open' : ''}`}>
      <h3 class="explore-fold__h">
        <button type="button" class="explore-fold__btn" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <span class="explore-fold__chev" aria-hidden="true">{open ? '\u25BE' : '\u25B8'}</span>
          <span class="explore-fold__title">{title}</span>
          {sub ? <span class="explore-fold__sub">{sub}</span> : null}
        </button>
      </h3>
      <div id={id} class="explore-fold__body" hidden={!open}>{open ? children : null}</div>
    </section>
  );
}

/** Loading, error with retry, or the verses (by chapter when there are many). */
export function VersesBody({ ctl, ranges, active, fold }: { ctl: Explore.ExploreController; ranges: readonly Explore.VerseRange[]; active: boolean; fold?: boolean }) {
  const { t } = useTranslation();
  const { state, retry } = useVerses(ctl, ranges, active);
  const [openCh, setOpenCh] = useState<number | null>(null);
  if (state.kind === 'loading') return <p class="explore-study__note" role="status">{t('explore.study.loading')}</p>;
  if (state.kind === 'error') {
    return (
      <div class="explore-study__note" role="alert">
        <p>{t('explore.study.error')}</p>
        <button type="button" class="kth-btn" onClick={retry}>{t('explore.retry')}</button>
      </div>
    );
  }
  const vs = state.verses;
  if (!(fold ?? true) || vs.length <= LONG_PASSAGE) return <VerseList verses={vs} />;
  const chapters = [...new Set(vs.map((v) => chapterOf(v.id)))];
  const first = openCh ?? chapters[0]!;
  return (
    <>
      {chapters.map((c) => (
        <Fold key={c} id={`explore-study-ch-${ranges[0]?.start}-${c}`} title={t('explore.study.chapter', { n: c })} open={first === c} onToggle={() => setOpenCh(first === c ? -1 : c)}>
          <VerseList verses={vs.filter((v) => chapterOf(v.id) === c)} />
        </Fold>
      ))}
    </>
  );
}

export const refOf = (ranges: readonly Explore.VerseRange[]): string => Explore.rangesRef(ranges, getLocalizedBookName);
