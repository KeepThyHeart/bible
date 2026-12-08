import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../../../hooks/useStore';
import { presentStore } from '../../stores/presentStore';
import { usePresenter } from '../../study/usePresenter';
import { buildFollowLink } from '../../lib/controlLink';
import { normalizePairCode, type LinkOutcome } from '../../lib/screenLink';
import { HandoffSection, JoinSection, useCopy } from '../control/sections';
import { endPresentation, ensureControllerSession, retryControllerSession, useSessionStatus } from './ensureSession';
import { linkOutcomeText } from './linkMessages';
import { linkScreenWithRetry } from './linkWithRetry';

export const HOWTO_SEEN_KEY = 'present-howto-seen';

function howtoSeen(): boolean {
  try { return localStorage.getItem(HOWTO_SEEN_KEY) === '1'; } catch { return false; }
}

/** The path a same-computer screen window opens: it follows our join code at once. */
export function screenWindowUrl(joinCode: string): string {
  return `/present/screen?join=${encodeURIComponent(joinCode)}`;
}

/** Three short steps, shown until dismissed (remembered per device). */
function HowTo() {
  const { t } = useTranslation();
  const [seen, setSeen] = useState(howtoSeen);
  if (seen) return null;
  const dismiss = (): void => {
    setSeen(true);
    try { localStorage.setItem(HOWTO_SEEN_KEY, '1'); } catch { /* shown again next time */ }
  };
  return (
    <div class="pz-tabbody__section">
      <ol class="pz-howto" aria-label={t('present.displays.howtoTitle', { defaultValue: 'How to present' })}>
        <li>{t('present.displays.howto1', { defaultValue: 'Open a screen: a window on this computer, scan the code on another device, or type the code a waiting screen shows.' })}</li>
        <li>{t('present.displays.howto2', { defaultValue: 'Choose what to show: type in the box, or press ▶ on a card in your plan.' })}</li>
        <li>{t('present.displays.howto3', { defaultValue: 'Move on with Next and Back, or your clicker keys.' })}</li>
      </ol>
      <div>
        <button type="button" class="pz-btn pz-howto__close" onClick={dismiss}>
          {t('present.displays.howtoGotIt', { defaultValue: 'Got it' })}
        </button>
      </div>
    </div>
  );
}

/** Type the 6-character code a waiting screen shows (the phone-controller path). */
function LinkScreen() {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [result, setResult] = useState<LinkOutcome | 'start-failed' | 'bad' | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const code = normalizePairCode(value);
    if (!code) { setResult('bad'); return; }
    setBusy(true);
    const outcome = await linkScreenWithRetry(code);
    setBusy(false);
    setResult(outcome);
    if (outcome === 'ok') setValue('');
  };

  return (
    <form class="pz-tabbody__section" onSubmit={event => void submit(event)}>
      <h2 class="pz-tabbody__heading">{t('present.displays.linkTitle', { defaultValue: 'Link a screen' })}</h2>
      <p class="present-panel__hint">
        {t('present.displays.linkHint', { defaultValue: 'A screen that is waiting shows a 6-character code. Type it here.' })}
      </p>
      <div class="pz-tabbody__row">
        <input
          type="text"
          class="pz-link-input"
          value={value}
          maxLength={9}
          autocomplete="off"
          autocapitalize="characters"
          spellcheck={false}
          aria-label={t('present.displays.linkLabel', { defaultValue: 'Screen code' })}
          onInput={event => { setValue((event.target as HTMLInputElement).value); setResult(null); }}
        />
        <button type="submit" class="pz-btn" disabled={busy || value.trim() === ''}>
          {t('present.displays.linkButton', { defaultValue: 'Link' })}
        </button>
      </div>
      <p role="status" class={result && result !== 'ok' ? 'pz-tabbody__error' : 'present-panel__hint'}>
        {result === 'bad'
          ? t('present.displays.linkBad', { defaultValue: 'That code did not work' })
          : result && linkOutcomeText(t, result)}
      </p>
    </form>
  );
}

/**
 * The Displays tab: which screens are connected and how to add one. Everything
 * about the audience side of the session lives here, so the Control tab is just
 * for presenting: join code / QR, a screen window for this computer, linking a
 * waiting screen by its code, the follow-along link, hand-off to another
 * controller, Leave, and End presentation.
 */
export function DisplaysTab() {
  const { t } = useTranslation();
  const view = usePresenter();
  const session = useStore(presentStore, () => presentStore.session);
  const status = useSessionStatus();
  const { copied, copy } = useCopy();
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeFailed, setCodeFailed] = useState(false);
  const connected = view.connection === 'live';

  // The session starts (or a saved one is restored) when this tab is opened, not when the
  // Presenter is: until someone sets up screens, everything runs on the local session.
  useEffect(() => { void ensureControllerSession(); }, []);

  // The End confirmation is a dialog: focus goes to Cancel when it opens and back to End when it closes.
  const endRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmWasOpen = useRef(false);
  useEffect(() => {
    if (confirmEnd) cancelRef.current?.focus();
    else if (confirmWasOpen.current) endRef.current?.focus();
    confirmWasOpen.current = confirmEnd;
  }, [confirmEnd]);

  if (!session) {
    return (
      <div class="pz-tabbody" data-tab="displays">
        {status.phase === 'starting' && <p role="status">{t('present.displays.starting', { defaultValue: 'Starting the presentation…' })}</p>}
        {status.phase === 'failed' && (
          <div class="pz-tabbody__section">
            <p class="pz-tabbody__error" role="alert">{status.error}</p>
            <p class="present-panel__hint">
              {t('present.displays.failedHint', { defaultValue: 'You can keep preparing; the preview works without a connection.' })}
            </p>
            <div><button type="button" class="pz-btn pz-btn--primary" onClick={() => void retryControllerSession()}>
              {t('present.displays.tryAgain', { defaultValue: 'Try again' })}
            </button></div>
          </div>
        )}
        {(status.phase === 'idle' || status.phase === 'ended') && (
          <div class="pz-tabbody__section">
            <p>
              {status.phase === 'ended'
                ? t('present.displays.ended', { defaultValue: 'The presentation has ended for every screen.' })
                : t('present.displays.noSession', { defaultValue: 'No screens are connected.' })}
            </p>
            <div><button type="button" class="pz-btn pz-btn--primary" onClick={() => void retryControllerSession()}>
              {t('present.displays.startNew', { defaultValue: 'Start a new presentation' })}
            </button></div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div class="pz-tabbody" data-tab="displays">
      <p class="pz-screens-chip" role="status">
        <i class="fa-solid fa-tv" aria-hidden="true" />
        {t('present.displays.screens', { count: connected ? view.viewers : 0, defaultValue: 'Screens connected: {count}' })}
      </p>

      <HowTo />

      <div class="pz-tabbody__section">
        <button
          type="button"
          class="pz-btn pz-btn--primary"
          onClick={() => { window.open(screenWindowUrl(session.joinCode), '_blank', 'noopener'); }}
        >
          <i class="fa-solid fa-up-right-from-square" aria-hidden="true" />{' '}
          {t('present.displays.openWindow', { defaultValue: 'Open a screen window' })}
        </button>
        <p class="present-panel__hint">
          {t('present.displays.openWindowHint', { defaultValue: 'For a second monitor or projector on this computer.' })}
        </p>
      </div>

      <LinkScreen />
      <JoinSection session={session} />
      <section class="present-panel__menu-section">
        <div class="pz-tabbody__row">
          <button
            type="button"
            class="pz-btn"
            data-testid="new-code"
            disabled={codeBusy}
            onClick={() => {
              setCodeBusy(true);
              setCodeFailed(false);
              void presentStore.rotateCode().then(ok => { setCodeBusy(false); setCodeFailed(!ok); });
            }}
          >
            <i class="fa-solid fa-rotate" aria-hidden="true" />{' '}
            {t('present.displays.newCode', { defaultValue: 'New code' })}
          </button>
        </div>
        <p class="present-panel__hint">
          {t('present.displays.newCodeHint', { defaultValue: 'Replaces the code and QR. Screens already linked stay linked; anyone with the old code can no longer join.' })}
        </p>
        {codeFailed && (
          <p class="pz-tabbody__error" role="alert">
            {t('present.displays.newCodeFailed', { defaultValue: 'Could not make a new code. Try again.' })}
          </p>
        )}
      </section>

      <section class="present-panel__menu-section">
        <h2 class="present-panel__menu-heading">{t('present.displays.followTitle', { defaultValue: 'Follow along' })}</h2>
        <p class="present-panel__hint">{t('present.displays.followHint', { defaultValue: 'A link for people who follow on their own phone.' })}</p>
        <button type="button" class="present-panel__button" onClick={() => void copy(buildFollowLink(session.joinCode), 'viewer')}>
          <i class="fa-solid fa-copy" aria-hidden="true" />
          {copied === 'viewer' ? t('present.copied') : t('present.displays.copyFollow', { defaultValue: 'Copy follow-along link' })}
        </button>
      </section>

      <HandoffSection session={session} />

      <section class="present-panel__menu-section">
        <div class="pz-tabbody__row">
          <button type="button" class="present-panel__button" onClick={() => presentStore.leave()}>
            {t('present.leave')}
          </button>
          {!confirmEnd && (
            <button type="button" class="pz-btn" ref={endRef} onClick={() => setConfirmEnd(true)}>
              {t('present.displays.end', { defaultValue: 'End presentation' })}
            </button>
          )}
        </div>
        <p class="present-panel__hint">{t('present.leaveHint')}</p>
        {confirmEnd && (
          <div
            class="pz-tabbody__row"
            role="alertdialog"
            aria-label={t('present.displays.end', { defaultValue: 'End presentation' })}
            onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setConfirmEnd(false); } }}
          >
            <span>{t('present.endConfirm')}</span>
            <button type="button" class="pz-btn pz-btn--danger" onClick={() => { setConfirmEnd(false); void endPresentation(); }}>
              {t('present.endYes')}
            </button>
            <button type="button" class="pz-btn" ref={cancelRef} onClick={() => setConfirmEnd(false)}>{t('common.cancel')}</button>
          </div>
        )}
      </section>
    </div>
  );
}
