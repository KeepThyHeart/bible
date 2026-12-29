/**
 * "Listen on your phone": a QR code (and the same address as text) that opens today's reading in the web app's audio
 * player. Progress is not saved there. The code is made on this computer; nothing is requested from any server.
 * The address of the web app comes from a saved setting, else from the accounts server address, else the user types it.
 */
import React, { useEffect, useState } from 'react';
import type { ReadingPlans } from '@bible/core/browser';
import { Dialog, Notice } from '@bible/ui';
import { useI18n } from '../../contexts/useI18n';
import { usePreferencesStore } from '../../stores/usePreferencesStore';
import { listenAddressFromAccounts, makeQrSvg } from './readingPlansAPI';
import { rpTextWith } from './rpText';
import { buildListenLink, isLoopbackUrl, normalizeListenWebUrl, resolveListenBase } from './listenAddress';

/** The most bytes the code holds (`MAX_QR_BYTES` of the QR encoder). */
export const LISTEN_QR_MAX_BYTES = 216;

export interface ListenQrDialogProps {
  open: boolean;
  onClose: () => void;
  view: ReadingPlans.TodayView;
  /** The translation the phone should read in (the open Bible tab's). */
  translation: string;
}

const safeTranslation = (abbr: string): string => (/^[A-Za-z0-9_-]{1,16}$/.test(abbr) ? abbr : 'KJV');
const qrDataUrl = (svg: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

const ListenQrDialog: React.FC<ListenQrDialogProps> = ({ open, onClose, view, translation }) => {
  const { t } = useI18n();
  const tx = (key: string, fallback: string) => rpTextWith(t, key, fallback);
  const saved = usePreferencesStore((s) => s.readingPlanListenWebUrl);
  const setSaved = usePreferencesStore((s) => s.setReadingPlanListenWebUrl);
  const [accountsUrl, setAccountsUrl] = useState('');
  const [svg, setSvg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState(saved);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setDraft(saved); setInvalid(false); setCopied(false);
    listenAddressFromAccounts().then((u) => { if (alive) setAccountsUrl(u); }).catch(() => { if (alive) setAccountsUrl(''); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const base = resolveListenBase(saved, accountsUrl);
  const link = base ? buildListenLink(base, view, safeTranslation(translation)) : null;
  const tooLong = link !== null && new TextEncoder().encode(link).length > LISTEN_QR_MAX_BYTES;

  useEffect(() => {
    setSvg(null);
    if (!open || !link || tooLong) return;
    let alive = true;
    makeQrSvg(link).then((s) => { if (alive) setSvg(s); }).catch(() => { /* the address stays as text */ });
    return () => { alive = false; };
  }, [open, link, tooLong]);

  const copy = () => {
    if (!link) return;
    void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => undefined);
  };
  const save = () => {
    const n = normalizeListenWebUrl(draft);
    if (n === null) { setInvalid(true); return; }
    setInvalid(false);
    setSaved(n);
  };

  const linkRow = link ? (
    <div className="flex flex-col gap-xs">
      <span className="text-sm kth-text-muted">{tx('readingPlans.listen.phone.address', 'Address')}</span>
      <code className="break-all text-xs" data-testid="listen-qr-link">{link}</code>
      <button type="button" className="kth-btn kth-btn--sm self-start" onClick={copy}>
        {copied ? tx('readingPlans.listen.phone.copied', 'Copied') : tx('readingPlans.listen.phone.copy', 'Copy')}
      </button>
    </div>
  ) : null;

  return (
    <Dialog open={open} onClose={onClose} size="md" title={tx('readingPlans.listen.phone.title', 'Listen on your phone')}
      footer={<button type="button" className="kth-btn" onClick={onClose}>{tx('readingPlans.listen.phone.close', 'Close')}</button>}>
      <div className="flex flex-col gap-md" data-testid="listen-qr-dialog">
        <p className="m-0">{tx('readingPlans.listen.phone.intro', "Scan this code with your phone to play today's reading. Your progress is not saved when you listen this way.")}</p>
        {!base ? <p className="m-0" data-testid="listen-qr-noaddress">{tx('readingPlans.listen.phone.noAddress', 'To make a code, enter the address of a web app that has audio turned on.')}</p> : null}
        {base && isLoopbackUrl(base) ? <Notice tone="warning" role="note">{tx('readingPlans.listen.phone.loopback', 'This address only works on this computer. Use the public address of your web app.')}</Notice> : null}
        {link && tooLong ? <Notice tone="warning" role="note">{tx('readingPlans.listen.phone.tooLong', "Today's reading is too long for a code. Copy the address instead.")}</Notice> : null}
        {svg ? (
          <div className="flex items-start gap-md">
            <img src={qrDataUrl(svg)} alt={tx('readingPlans.listen.phone.title', 'Listen on your phone')} width={176} height={176}
              className="rounded bg-white" data-testid="listen-qr-image" />
            {linkRow}
          </div>
        ) : linkRow}
        <div className="flex flex-col gap-xs">
          <label className="text-sm" htmlFor="listen-qr-address">{tx('readingPlans.listen.phone.addressLabel', 'Web app address')}</label>
          <div className="flex gap-sm">
            <input id="listen-qr-address" className="kth-input flex-1" type="url" inputMode="url" placeholder="https://" value={draft}
              onChange={(e) => { setDraft(e.currentTarget.value); setInvalid(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
            <button type="button" className="kth-btn" onClick={save}>{tx('readingPlans.listen.phone.save', 'Save')}</button>
          </div>
          {invalid ? <span className="text-sm" role="alert" style={{ color: 'var(--kth-danger, #b00020)' }}>{tx('readingPlans.listen.phone.invalidAddress', 'Enter a full address that starts with https://')}</span> : null}
        </div>
      </div>
    </Dialog>
  );
};

export default ListenQrDialog;
