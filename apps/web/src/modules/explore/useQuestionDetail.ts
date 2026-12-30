import { useEffect, useState } from 'preact/hooks';
import type { Explore } from '@bible/core/browser';

export type VersesOf = (q: Explore.PlayQuestion) => Promise<Explore.ShownVerse[]>;

/** The controller's `versesOf`, bound; undefined for a controller that has none. */
export function versesOfFn(ctl: Explore.ExploreController): VersesOf | undefined {
  const f = (ctl as unknown as { versesOf?: VersesOf }).versesOf;
  return typeof f === 'function' ? f.bind(ctl) : undefined;
}

const showsItsVerses = (q: Explore.PlayQuestion): boolean => q.form === 'blanks' || q.form === 'slips' || q.form === 'odd' || q.kind === 'topic' || q.kind === 'verse_order';

/**
 * The verses behind a question (text and reference), fetched when the question is shown so they are there when a
 * wrong answer needs them. Not for the questions that show their verses whole already. A late result for an older question is dropped.
 */
export function useQuestionDetail(versesOf: VersesOf | undefined, q: Explore.PlayQuestion | null, token: string): Explore.ShownVerse[] | undefined {
  const [got, setGot] = useState<{ token: string; verses: Explore.ShownVerse[] } | null>(null);
  useEffect(() => {
    if (!q || !versesOf || showsItsVerses(q)) return;
    let live = true;
    versesOf(q).then((verses) => { if (live) setGot({ token, verses }); }, () => undefined);
    return () => { live = false; };
  }, [token]);
  return got && got.token === token && got.verses.length > 0 ? got.verses : undefined;
}
