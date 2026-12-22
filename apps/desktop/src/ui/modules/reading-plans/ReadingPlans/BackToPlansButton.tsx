/**
 * "Back to reading plans" at the foot of the app's inner pages (full plan, Calendar, Add), so the way home is at
 * hand after scrolling down. It takes the page to its top and hands focus to the page heading: the button itself is
 * about to go.
 */
import React from 'react';
import { useI18n } from '../../../contexts/useI18n';
import { rpTextWith } from '../rpText';

const BackToPlansButton: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  const { t } = useI18n();
  return (
    <button type="button" className="kth-btn self-start" data-testid="back-to-plans"
      onClick={(ev) => {
        ev.currentTarget.closest('.kth-app-page')?.querySelector<HTMLHeadingElement>('h1')?.focus();
        onClick();
      }}>
      {rpTextWith(t, 'readingPlans.nav.backToPlans', 'Back to reading plans')}
    </button>
  );
};

export default BackToPlansButton;
