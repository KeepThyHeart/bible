/**
 * "Listen on phone": a QR code (and the same link to copy) that opens this plan at its day in the web app. The phone
 * keeps its own place and nothing comes back by itself, so what was heard there is marked here by day number.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ReadingPlans } from '@bible/core/browser';
import { Dialog } from '@bible/ui';
import { qrSvg } from '../../../../../../web/src/modules/present/lib/qr';
import { useI18n } from '../../../contexts/useI18n';
import { copyToClipboard } from '../../../services/verseCopyService';
import { rpTextWith } from '../rpText';
import type { PhoneLink } from './phoneLink';

export interface ListenOnPhoneDialogProps {
  open: boolean;
  onClose: () => void;
  phone: PhoneLink;
  dayCount: number;
  /** Mark days 1 to `day` read. False when it failed (the caller shows why). */
  onMarkThrough: (day: number) => Promise<boolean>;
}

/** Which days the code covers, for the line under it. */
function includes(link: ReadingPlans.PlanLink, lastDay: number): { key: string; fallback: string; params: Record<string, number> } {
  if (link.kind === 'stock') return { key: 'whole', fallback: 'Opens at day {day}. Includes the whole plan.', params: { day: link.day } };
  if (lastDay === link.firstDay) return { key: 'oneDay', fallback: 'Includes day {day}', params: { day: lastDay } };
  return { key: 'days', fallback: 'Includes days {first}-{last}', params: { first: link.firstDay, last: lastDay } };
}

const ListenOnPhoneDialog: React.FC<ListenOnPhoneDialogProps> = ({ open, onClose, phone, dayCount, onMarkThrough }) => {
  const { t } = useI18n();
  const tx = (key: string, fallback: string, params: Record<string, unknown> = {}) => rpTextWith(t, `readingPlans.phone.${key}`, fallback, params);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [through, setThrough] = useState('');
  const [marked, setMarked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const url = phone.link?.url ?? null;
  const qr = useMemo(() => (url ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(url))}` : null), [url]);

  useEffect(() => {
    if (!open) return;
    setThrough(String(phone.day));
    setMarked(null);
    // Only when the dialog opens: marking days moves the plan's day, and the typed number must stay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => { setCopied(null); }, [open, url]);

  const day = Number(through);
  const dayValid = Number.isInteger(day) && day >= 1 && day <= dayCount;
  const mark = async () => {
    setBusy(true);
    setMarked(null);
    try { if (await onMarkThrough(day)) setMarked(day); } finally { setBusy(false); }
  };
  const covered = phone.link && includes(phone.link.link, phone.link.lastDay);
  const partial = phone.link !== null && phone.link.lastDay < dayCount;

  return (
    <Dialog open={open} onClose={onClose} title={tx('title', 'Listen on phone')} size="sm"
      footer={<button type="button" className="kth-btn" onClick={onClose}>{tx('close', 'Close')}</button>}>
      <div className="flex flex-col gap-md text-sm" data-testid="listen-on-phone">
        {qr && covered ? (
          <section className="flex flex-col gap-sm items-start">
            <p className="m-0">{tx('scan', "Scan the code with the phone's camera to open this plan in the web app.")}</p>
            <img src={qr} alt={tx('qrAlt', 'QR code with the link to this plan')} width={264} height={264} className="rounded bg-white" data-testid="phone-qr" />
            <p className="m-0" data-testid="phone-includes">{tx(covered.key, covered.fallback, covered.params)}</p>
            {partial ? <p className="m-0 kth-text-muted">{tx('moreLater', 'For later days, scan a new code then.')}</p> : null}
            <div className="flex flex-wrap items-center gap-sm">
              <button type="button" className="kth-btn kth-btn--sm" onClick={() => { void copyToClipboard(url!).then(setCopied); }}>{tx('copy', 'Copy link')}</button>
              <span role="status">{copied === null ? '' : copied ? tx('copied', 'Link copied') : tx('copyFailed', 'The link could not be copied.')}</span>
            </div>
          </section>
        ) : (
          <p className="m-0" role="alert">{tx('tooLong', 'Day {day} has too many readings to fit in a code.', { day: phone.day })}</p>
        )}
        <form className="flex flex-col gap-xs" onSubmit={(ev) => { ev.preventDefault(); if (dayValid && !busy) void mark(); }}>
          <label htmlFor="rp-phone-through">{tx('throughLabel', 'After listening, mark the plan as read through day')}</label>
          <div className="flex flex-wrap items-center gap-sm">
            <input id="rp-phone-through" type="number" className="kth-input" style={{ inlineSize: '6rem' }} min={1} max={dayCount} step={1} value={through}
              aria-describedby="rp-phone-through-hint" onChange={(ev) => { setThrough(ev.target.value); setMarked(null); }} />
            <button type="submit" className="kth-btn kth-btn--sm" disabled={!dayValid || busy}>{tx('markThrough', 'Mark as read')}</button>
            <span role="status">{marked === null ? '' : tx('marked', 'Read through day {day}', { day: marked })}</span>
          </div>
          <span id="rp-phone-through-hint" className="kth-text-muted">{tx('throughHint', 'The phone keeps its own place and shows the last day listened to.')}</span>
        </form>
      </div>
    </Dialog>
  );
};

export default ListenOnPhoneDialog;
