import { cx } from './labels';
import type { PracticeLabels } from './labels';

export interface PersistNoticeProps {
  strong?: boolean;
  onCreateAccount?: () => void;
  onDismiss: () => void;
  labels: PracticeLabels;
  className?: string;
}

export function PersistNotice({ strong, onCreateAccount, onDismiss, labels, className }: PersistNoticeProps) {
  return (
    <div className={cx('kth-practice__notice', strong && 'kth-practice__notice--strong', className)} role="note">
      <p className="kth-practice__notice-text">
        {strong ? labels.noticeStrong : labels.noticeText}
        {/* Ask to sign up only when there is a way to (accounts on and available here). */}
        {onCreateAccount && <> {labels.noticeSignUp}</>}
      </p>
      <div className="kth-practice__notice-actions">
        {onCreateAccount && (
          <button type="button" className="kth-btn kth-btn--primary" onClick={onCreateAccount}>
            {labels.createAccount}
          </button>
        )}
        <button type="button" className="kth-btn" onClick={onDismiss}>
          {labels.notNow}
        </button>
      </div>
    </div>
  );
}
