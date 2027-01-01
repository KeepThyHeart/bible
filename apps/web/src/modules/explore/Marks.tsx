import { useTranslation } from 'react-i18next';

export type MarkState = 'done' | 'partly' | 'todo' | 'waiting';

export interface MarkProps {
  state: MarkState;
  /** partly: the share done, 0-1. */
  share?: number;
  /** Side in px; default 28. */
  size?: number;
  /** Hide the words for screen readers when the line beside it says it already. */
  quiet?: boolean;
}

const R = 13;
const C = 2 * Math.PI * R;

/**
 * The one mark of Explore: a green disc with a white check is finished (green means nothing else); a blue ring filled
 * by its share is partly done; an empty grey ring has not begun; a dashed grey ring waits.
 */
export function Mark({ state, share = 0, size = 28, quiet }: MarkProps) {
  const { t } = useTranslation();
  const f = Math.max(0.06, Math.min(0.94, share));
  return (
    <span class={`explore-mark explore-mark--${state}`} data-mark={state} style={{ inlineSize: `${size}px`, blockSize: `${size}px` }}>
      <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
        {state === 'done' ? (
          <>
            <circle cx="16" cy="16" r="15" class="explore-mark__disc" />
            <path d="M9 16.5l5 5 9.5-11" class="explore-mark__tick" />
          </>
        ) : state === 'partly' ? (
          <>
            <circle cx="16" cy="16" r={R} class="explore-mark__ring" />
            <circle cx="16" cy="16" r={R / 2} class="explore-mark__pie" stroke-dasharray={`${f * Math.PI * R} ${Math.PI * R}`} transform="rotate(-90 16 16)" />
          </>
        ) : <circle cx="16" cy="16" r={R} class={`explore-mark__ring${state === 'waiting' ? ' explore-mark__ring--dash' : ''}`} />}
      </svg>
      {quiet ? null : <span class="kth-visually-hidden">{t(`explore.mark.${state}`)}</span>}
    </span>
  );
}

/** A small progress circle (overall share toward the patch). */
export function ProgressRing({ percent, size = 30, label }: { percent: number; size?: number; label: string }) {
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <svg class="explore-ring" viewBox="0 0 32 32" width={size} height={size} role="img" aria-label={label}>
      <circle cx="16" cy="16" r={R} class="explore-ring__track" />
      <circle cx="16" cy="16" r={R} class="explore-ring__fill" stroke-dasharray={`${(p / 100) * C} ${C}`} transform="rotate(-90 16 16)" />
    </svg>
  );
}
