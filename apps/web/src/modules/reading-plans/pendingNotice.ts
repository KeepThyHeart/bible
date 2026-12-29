/**
 * At start: when a listening to a plan day is still waiting for "Mark today's reading as done?", say so with a small
 * bar (not a pop-up over the Bible) that opens Reading plans, where the question is. Nothing is ticked here.
 */
import { PendingListenStore, worthAsking } from '@bible/audio';
import { openApp } from '../../host/appHost';
import { loadRpTranslator } from './rpT';

export const PENDING_NOTICE_ID = 'rp-pending-notice';

export async function showPendingNotice(storage: Storage = window.localStorage): Promise<void> {
  if (!worthAsking(new PendingListenStore(storage).load())) return;
  if (document.querySelector(`[data-testid="${PENDING_NOTICE_ID}"]`)) return;
  const t = await loadRpTranslator(document.documentElement.lang || 'en');
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.setAttribute('data-testid', PENDING_NOTICE_ID);
  el.style.cssText = 'position:fixed;inset-inline:12px;bottom:60px;z-index:9000;padding:8px 12px;border-radius:8px;'
    + 'background:#222;color:#fff;font:14px system-ui,sans-serif;display:flex;gap:12px;align-items:center;';
  const text = document.createElement('span');
  text.textContent = t('readingPlans.listen.pendingNotice');
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = t('readingPlans.listen.pendingOpen');
  open.style.cssText = 'margin-inline-start:auto;border:1px solid #fff;border-radius:6px;background:none;color:inherit;padding:6px 10px;font:inherit;cursor:pointer;';
  open.onclick = () => { el.remove(); void openApp('reading-plans'); };
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '\u00d7';
  close.setAttribute('aria-label', t('readingPlans.bar.dismiss'));
  close.style.cssText = 'background:none;border:0;color:inherit;font-size:20px;cursor:pointer;';
  close.onclick = () => el.remove();
  el.append(text, open, close);
  document.body.append(el);
}
