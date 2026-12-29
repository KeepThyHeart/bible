/**
 * The "listen on your phone" link on the web (`<base>/#/@listen/1/<translation>/<passages>[/<day>[/<plan>]]`), entry-chunk
 * half: take the raw hash out of the address bar before anything else runs, keep it in memory only, and say so when
 * audio is off. Nothing here imports the audio package. The link is untrusted: `listenLinkOpen.ts` (lazy) parses it
 * strictly and opens the player on its passages without sound. No account, no sign-in, no progress tracking.
 */
import { getClientConfig } from '../../utils/clientConfig';
import { isEnabled } from '../../utils/featureFlags';

/** Same as `LISTEN_LINK_PREFIX` of `@bible/audio` (kept literal so the entry chunk stays free of it). */
const PREFIX = '#/@listen/';

export type LinkNoticeKind = 'invalid' | 'audioOff' | 'translation';

let takenHash: string | null = null;

function basePath(): string {
  const b = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  return b.startsWith('/') ? b : '/';
}

/** Boot, before the config is known: take the link out of the address bar and keep the raw hash in memory. */
export function takeListenUrl(): void {
  if (typeof location === 'undefined' || !location.hash.startsWith(PREFIX)) return;
  takenHash = location.hash.slice(0, 1000);
  try {
    history.replaceState(null, '', basePath());
  } catch { /* the address bar keeps the link; it was already taken */ }
  watchForAudioOff();
}

/** The raw hash taken at boot, once (then null). */
export function takeListenHash(): string | null {
  const h = takenHash;
  takenHash = null;
  return h;
}

/** Tests only. */
export function setListenHashForTests(hash: string | null): void {
  takenHash = hash;
}

/** With audio off nothing consumes the link: once the config is known, say so. */
function watchForAudioOff(): void {
  let tries = 0;
  const tick = () => {
    if (takenHash === null) return;
    // Only once the server's answer is in: before that every flag reads as its default (off).
    if (getClientConfig().features !== undefined) {
      if (!isEnabled('audio')) { takenHash = null; void showLinkNotice('audioOff'); }
      return;
    }
    if (++tries < 40) setTimeout(tick, 500);
  };
  setTimeout(tick, 0);
}

const KEYS: Record<LinkNoticeKind, string> = {
  invalid: 'readingPlans.listen.link.invalid',
  audioOff: 'readingPlans.listen.link.audioOff',
  translation: 'readingPlans.listen.link.translation',
};

/** A small dismissible message in plain DOM: it must work when the audio module (and its styles) are not loaded. */
export async function showLinkNotice(kind: LinkNoticeKind, params: Record<string, string> = {}): Promise<void> {
  const { loadRpTranslator } = await import('../reading-plans/rpT');
  const t = await loadRpTranslator(document.documentElement.lang || 'en');
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.setAttribute('data-testid', 'listen-link-notice');
  el.style.cssText = 'position:fixed;inset-inline:12px;bottom:12px;z-index:10000;padding:12px 16px;border-radius:8px;'
    + 'background:#222;color:#fff;font:14px system-ui,sans-serif;display:flex;gap:12px;align-items:center;';
  const text = document.createElement('span');
  text.textContent = t(KEYS[kind], params);
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '\u00d7';
  close.setAttribute('aria-label', t('readingPlans.bar.dismiss'));
  close.style.cssText = 'margin-inline-start:auto;background:none;border:0;color:inherit;font-size:20px;cursor:pointer;';
  close.onclick = () => el.remove();
  el.append(text, close);
  document.body.append(el);
  setTimeout(() => el.remove(), 15000);
}
