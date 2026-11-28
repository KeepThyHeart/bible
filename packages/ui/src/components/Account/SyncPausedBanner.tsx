import { useState } from 'react';
import { DEFAULT_SYNC_PAUSED_LABELS } from './labels';
import type { SyncPausedBannerProps } from './types';

export function SyncPausedBanner({ direction, deletes, onContinue, onKeep, busy = false, labels }: SyncPausedBannerProps) {
  const l = { ...DEFAULT_SYNC_PAUSED_LABELS, ...labels };
  const [working, setWorking] = useState(false);
  const disabled = busy || working;
  async function run(fn: () => Promise<void> | void) {
    setWorking(true);
    try { await fn(); } catch { /* the host reports failures */ } finally { setWorking(false); }
  }
  return (
    <div className="kth-account__banner" role="alert">
      <p><strong>{direction === 'send' ? l.sendTitle : l.receiveTitle}</strong></p>
      <p>{direction === 'send' ? l.sendBody : l.receiveBody}</p>
      <ul className="kth-account__list">
        {deletes.map((d) => <li key={d.typeLabel}>{d.typeLabel}: {d.count}</li>)}
      </ul>
      <div className="kth-account__actions">
        <button type="button" className="kth-btn" disabled={disabled} onClick={() => { void run(onContinue); }}>{l.continue}</button>
        <button type="button" className="kth-btn kth-btn--primary" disabled={disabled} onClick={() => { void run(onKeep); }}>{direction === 'send' ? l.keepThem : l.keepMine}</button>
      </div>
    </div>
  );
}
