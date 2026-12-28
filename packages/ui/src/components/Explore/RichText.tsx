import type { ReactNode } from 'react';
import type { Explore } from '@bible/core/browser';

const STYLE_CLASS: Record<NonNullable<Explore.RichRun['s']>, string> = {
  divine_name: 'divine-name',
  supplied: 'supplied',
  words_of_christ: 'christ-words',
};

/** The divine name arrives as "LORD" (BSB) or "Lord" (KJV); both draw as an initial capital with small capitals. */
export function divineForm(text: string): string {
  const chars = Array.from(text);
  return chars.length < 2 ? text : chars[0]! + chars.slice(1).join('').toLowerCase();
}

/** One run of Bible text in its style (divine name small caps, supplied words italic, words of Christ red). */
export function RichRun({ run }: { run: Explore.RichRun }) {
  if (!run.s) return <>{run.t}</>;
  return <span className={STYLE_CLASS[run.s]}>{run.s === 'divine_name' ? divineForm(run.t) : run.t}</span>;
}

const GAP = /_{3,}/;

export interface RichTextProps {
  runs: Explore.RichText;
  /** When set, a run of underscores in plain text becomes a visible gap with this accessible name. */
  gapLabel?: string;
}

/** Bible text the way the Bible pane draws it. Inline: wrap it in the element you need. */
export function RichTextView({ runs, gapLabel }: RichTextProps): ReactNode {
  return (
    <>
      {runs.map((r, i) => {
        if (!gapLabel || r.s || !GAP.test(r.t)) return <RichRun key={i} run={r} />;
        const parts = r.t.split(/(_{3,})/);
        return (
          <span key={i}>
            {parts.map((p, k) => (GAP.test(p)
              ? <span key={k} className="kth-explore-q__gap" role="img" aria-label={gapLabel} />
              : p))}
          </span>
        );
      })}
    </>
  );
}

/** Plain text of rich runs (for accessible names and announcements). */
export function richPlain(runs: Explore.RichText): string {
  return runs.map((r) => r.t).join('');
}
