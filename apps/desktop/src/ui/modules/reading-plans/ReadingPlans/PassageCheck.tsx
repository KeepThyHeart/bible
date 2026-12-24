/**
 * One passage of a reading plan: a tick box, then the passage as a link that opens it. The arrow at the end of the
 * link shows that clicking the name goes to the passage; only the box ticks it.
 */
import React from 'react';
import { Checkbox } from '@bible/ui';
import { useI18n } from '../../../contexts/useI18n';
import { rpTextWith } from '../rpText';

export interface PassageCheckProps {
  text: string;
  checked: boolean;
  /** Accessible name of the tick box. */
  checkLabel: string;
  onToggle: (checked: boolean) => void;
  onOpen: () => void;
  /** Muted text before the passage (the plan's name). */
  prefix?: string;
  /** How the passage text looks once read. */
  doneStyle?: React.CSSProperties;
}

const PassageCheck: React.FC<PassageCheckProps> = ({ text, checked, checkLabel, onToggle, onOpen, prefix, doneStyle }) => {
  const { t } = useI18n();
  return (
    <>
      <Checkbox checked={checked} tone="success" size="lg" ariaLabel={checkLabel} onChange={onToggle} />
      <span className="min-w-0">
        {prefix ? <span className="kth-text-muted">{prefix}</span> : null}
        <button type="button" className="kth-link" title={rpTextWith(t, 'readingPlans.passage.goTo', 'Go to passage')}
          aria-label={t('readingPlans.card.openReading', { reading: text })} onClick={onOpen}>
          <span style={checked ? doneStyle : undefined}>{text}</span>
          <svg className="kth-rtl-mirror ms-xs" style={{ display: 'inline-block', verticalAlign: 'text-bottom' }} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4M14 4h6v6M20 4 10 14" />
          </svg>
        </button>
      </span>
    </>
  );
};

export default PassageCheck;
