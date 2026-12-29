import { describe, it, expect, beforeEach } from 'vitest';
import { PendingListenStore } from '@bible/audio';
import { showPendingNotice, PENDING_NOTICE_ID } from '../pendingNotice';

const rec = (heard: boolean) => ({
  v: 1 as const, enrollmentId: 'e1', planName: 'Plan', day: 2, startedAt: '2026-12-28T10:00:00.000Z',
  readings: [{ reading: 0, label: 'Psalms 1', heard }],
});

describe('pending question reminder at start', () => {
  beforeEach(() => { localStorage.clear(); document.body.innerHTML = ''; });
  it('shows a small notice when something was heard and not answered', async () => {
    new PendingListenStore(localStorage).save(rec(true));
    await showPendingNotice();
    const el = document.querySelector(`[data-testid="${PENDING_NOTICE_ID}"]`);
    expect(el?.textContent).toContain('Reading plans');
    await showPendingNotice();
    expect(document.querySelectorAll(`[data-testid="${PENDING_NOTICE_ID}"]`)).toHaveLength(1);
  });
  it('says nothing when nothing was heard, or there is no record', async () => {
    await showPendingNotice();
    new PendingListenStore(localStorage).save(rec(false));
    await showPendingNotice();
    expect(document.querySelector(`[data-testid="${PENDING_NOTICE_ID}"]`)).toBeNull();
  });
});
