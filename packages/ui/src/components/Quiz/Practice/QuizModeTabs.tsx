import type { KeyboardEvent } from 'react';
import { cx } from './labels';

export interface QuizModeTabsProps {
  mode: 'quiz' | 'practice';
  onMode: (mode: 'quiz' | 'practice') => void;
  labels: { quiz: string; practice: string };
  className?: string;
}

export function QuizModeTabs({ mode, onMode, labels, className }: QuizModeTabsProps) {
  const modes = ['quiz', 'practice'] as const;
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 'quiz' : e.key === 'End' ? 'practice' : mode === 'quiz' ? 'practice' : 'quiz';
    onMode(next);
    const tab = (e.currentTarget.parentElement as HTMLElement | null)?.querySelector<HTMLElement>(`[data-mode="${next}"]`);
    tab?.focus();
  };
  return (
    <div className={cx('kth-practice__tabs', className)} role="tablist">
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          role="tab"
          data-mode={m}
          aria-selected={mode === m}
          tabIndex={mode === m ? 0 : -1}
          className={cx('kth-practice__tab', mode === m && 'kth-practice__tab--on')}
          onClick={() => onMode(m)}
          onKeyDown={onKey}
        >
          {labels[m]}
        </button>
      ))}
    </div>
  );
}
