/**
 * The `/present/screen` page: a screen that is set up first and told which
 * presenter to follow afterwards.
 *
 * The usual order is the other way round (the controller makes a session and
 * the screen opens its join link). This page covers the room where the
 * projector is already on and the person with the phone arrives later: the
 * screen shows a pairing code and QR, the controller claims it, and the
 * server tells this page which join code to follow. A screen never holds a
 * control token and never creates a session.
 *
 * Same bundle as the viewer, so the same rule applies: plain English, no
 * i18n, no icon font, no stores.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { API_BASE } from '../../../utils/apiUrl';
import { ViewerApp } from './ViewerApp';
import { useFullscreen } from './viewerChrome';
import { qrSvg } from './qr';
import {
  buildPairLink, formatPairCode, normalizeJoinCode, readScreenCode, requestScreenCode, SCREEN_LINK_KEY,
} from './screenLink';
import { openLobby, type Lobby } from './transport/lobbyChannel';

const UNLINKED_KEY = 'present-screen-unlinked';
/** How long to wait for a controller tab in this browser to answer `who-is-there`. */
export const LOBBY_WAIT_MS = 600;
export const NOTICE_MS = 6000;
export const CLOSED_BACK_MS = 5000;
const POLL_MS = 2000;
/** After a network error the poll backs off (2s, 4s, 8s ...) up to this. */
const MAX_BACKOFF_MS = 30_000;
/** The code on the wall and its secret survive a reload of this tab (never localStorage: it is a bearer secret). */
const PAIR_KEY = 'present-screen-pair';

type Phase = 'checking' | 'lobby' | 'setup' | 'linked';

interface Linked {
  code: string;
  /** Show the "Linked to the presenter in this browser" notice. */
  notice: boolean;
}

function readUnlinked(): string[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(UNLINKED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** A join code this tab was unlinked from must not pull it back in on the next announcement. */
function rememberUnlinked(code: string): void {
  try {
    const list = readUnlinked();
    if (!list.includes(code)) sessionStorage.setItem(UNLINKED_KEY, JSON.stringify([...list, code]));
  } catch {
    // Private mode: the guard lasts only as long as this component's own state.
  }
}

function readRemembered(): string | null {
  try {
    return localStorage.getItem(SCREEN_LINK_KEY);
  } catch {
    return null;
  }
}

function writeRemembered(code: string | null): void {
  try {
    if (code) localStorage.setItem(SCREEN_LINK_KEY, code);
    else localStorage.removeItem(SCREEN_LINK_KEY);
  } catch {
    // Not remembered; fine.
  }
}

/** `gone` only for a definite 404 or 410; a network error or a 5xx says nothing about the session. */
async function sessionExists(code: string): Promise<'ok' | 'gone' | 'error'> {
  try {
    const response = await fetch(`${API_BASE}/api/present/j/${encodeURIComponent(code)}/state`);
    if (response.status === 200) return 'ok';
    return response.status === 404 || response.status === 410 ? 'gone' : 'error';
  } catch {
    return 'error';
  }
}

interface StoredPair {
  pairCode: string;
  screenSecret: string;
}

function readStoredPair(): StoredPair | null {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(PAIR_KEY) ?? 'null') as Partial<StoredPair> | null;
    return parsed && typeof parsed.pairCode === 'string' && typeof parsed.screenSecret === 'string'
      ? { pairCode: parsed.pairCode, screenSecret: parsed.screenSecret }
      : null;
  } catch {
    return null;
  }
}

function writeStoredPair(pair: StoredPair | null): void {
  try {
    if (pair) sessionStorage.setItem(PAIR_KEY, JSON.stringify(pair));
    else sessionStorage.removeItem(PAIR_KEY);
  } catch {
    // Kept in memory only.
  }
}

/**
 * `?join=<code>` is a one-shot hand-off: read it, drop it from the address so a
 * reload after Unlink does not pull the screen back in, and fold it to the
 * canonical 8-character code (null when it is not one).
 */
function takeJoinParam(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('join');
  if (raw === null) return null;
  params.delete('join');
  const query = params.toString();
  try {
    window.history.replaceState(window.history.state, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
  } catch {
    // The address stays as it is.
  }
  return normalizeJoinCode(raw);
}

export function ScreenApp(): preact.JSX.Element {
  const screenId = useMemo(() => Math.random().toString(36).slice(2, 10), []);
  const lobbyRef = useRef<Lobby | null>(null);
  const [phase, setPhase] = useState<Phase>('checking');
  const [linked, setLinked] = useState<Linked | null>(null);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [noticeOn, setNoticeOn] = useState(false);
  // Bumped to restart the setup (new code) after an unlink or a session end.
  const [round, setRound] = useState(0);
  const phaseRef = useRef<Phase>('checking');
  // The ref moves with the state at once: a lobby reply can arrive before the re-render.
  const goPhase = useCallback((next: Phase) => { phaseRef.current = next; setPhase(next); }, []);
  // Read inside the lobby subscription below, so it must exist before that effect.
  const pairCodeRef = useRef<string | null>(null);
  pairCodeRef.current = pairCode;
  const { isFullscreen, toggle } = useFullscreen();

  if (!lobbyRef.current) lobbyRef.current = openLobby();

  useEffect(() => () => lobbyRef.current?.close(), []);

  const follow = useCallback((code: string, notice: boolean) => {
    writeRemembered(code);
    writeStoredPair(null);
    setLinked({ code, notice });
    setNoticeOn(notice);
    goPhase('linked');
    lobbyRef.current?.post({ type: 'screen-linked', screenId, joinCode: code });
  }, [screenId, goPhase]);

  const backToSetup = useCallback((code: string | null) => {
    if (code) rememberUnlinked(code);
    writeRemembered(null);
    writeStoredPair(null);
    setLinked(null);
    setNoticeOn(false);
    setPairCode(null);
    goPhase('setup');
    setRound(r => r + 1);
  }, [goPhase]);

  const unlink = useCallback(() => {
    const code = linked?.code ?? null;
    if (code) lobbyRef.current?.post({ type: 'screen-unlinked', screenId, joinCode: code });
    backToSetup(code);
  }, [linked, screenId, backToSetup]);

  // Hear the controllers of this browser. Subscribed once, on mount and before anything is
  // posted: a reply to `who-is-there` or `screen-waiting` can come back before any later effect
  // would have subscribed. What a message means depends on the phase (a ref, so it is current).
  useEffect(() => {
    const lobby = lobbyRef.current;
    if (!lobby) return undefined;
    return lobby.subscribe(message => {
      const current = phaseRef.current;
      if (current === 'linked' || current === 'checking') return;
      if (message.type === 'controller-here') {
        if (readUnlinked().includes(message.joinCode)) return;
        follow(message.joinCode, true);
      } else if (message.type === 'who-is-there' && current === 'setup') {
        lobby.post({ type: 'screen-waiting', screenId, pairCode: pairCodeRef.current ?? undefined });
      }
    });
  }, [follow, screenId]);

  // Boot: ?join=<code>, then the remembered link, then same-browser controllers.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const direct = takeJoinParam();
      if (direct && !readUnlinked().includes(direct)) {
        follow(direct, false);
        return;
      }
      const remembered = readRemembered();
      if (remembered) {
        const exists = await sessionExists(remembered);
        if (cancelled) return;
        // Only a definite "gone" forgets the link. When the network is down the wall keeps
        // following it: the viewer retries on its own and reports the end of the session.
        if (exists !== 'gone') {
          follow(remembered, false);
          return;
        }
        writeRemembered(null);
      }
      goPhase('lobby');
      lobbyRef.current?.post({ type: 'who-is-there' });
      await new Promise(resolve => setTimeout(resolve, LOBBY_WAIT_MS));
      // A controller-here during the wait has already moved the phase on.
      if (!cancelled && phaseRef.current === 'lobby') goPhase('setup');
    })();
    return () => { cancelled = true; };
  }, [follow, goPhase]);

  // Setup: get a pairing code and watch for a controller to claim it.
  useEffect(() => {
    if (phase !== 'setup') return;
    let cancelled = false;
    let pair: StoredPair | null = readStoredPair();
    let busy = false;
    let failures = 0;
    let nextAt = 0;
    if (pair) setPairCode(pair.pairCode);

    /** A network error keeps the code on the wall and retries later, 2s then 4s, 8s ... */
    const backOff = (): void => {
      failures++;
      nextAt = Date.now() + Math.min(POLL_MS * 2 ** failures, MAX_BACKOFF_MS);
    };

    const fresh = async (): Promise<void> => {
      const made = await requestScreenCode();
      if (cancelled) return;
      if (!made) {
        pair = null;
        writeStoredPair(null);
        setPairCode(null);
        backOff();
        return;
      }
      failures = 0;
      pair = { pairCode: made.pairCode, screenSecret: made.screenSecret };
      writeStoredPair(pair);
      setPairCode(pair.pairCode);
      lobbyRef.current?.post({ type: 'screen-waiting', screenId, pairCode: pair.pairCode });
    };
    const tick = async (): Promise<void> => {
      if (busy || Date.now() < nextAt) return;
      busy = true;
      try {
        if (!pair) {
          await fresh();
          return;
        }
        const result = await readScreenCode(pair.pairCode, pair.screenSecret);
        if (cancelled) return;
        if (result.status === 'gone') await fresh(); // expired, or the server restarted
        else if (result.status === 'error') backOff(); // keep the code on the wall
        else if (result.status === 'linked') follow(result.joinCode, false);
        else failures = 0;
      } finally {
        busy = false;
      }
    };

    void tick();
    const interval = setInterval(() => void tick(), POLL_MS);
    return () => { cancelled = true; clearInterval(interval); };
  }, [phase, round, screenId, follow]);

  // The "linked in this browser" notice goes away on its own.
  useEffect(() => {
    if (!noticeOn) return;
    const timer = setTimeout(() => setNoticeOn(false), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [noticeOn, linked?.code]);

  // The followed session ended: show the closed screen a moment, then start over.
  const closedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (closedTimer.current) clearTimeout(closedTimer.current); }, []);
  const onClosed = useCallback(() => {
    if (closedTimer.current) clearTimeout(closedTimer.current);
    const code = linked?.code ?? null;
    closedTimer.current = setTimeout(() => backToSetup(code), CLOSED_BACK_MS);
  }, [linked, backToSetup]);

  if (phase === 'linked' && linked) {
    return (
      <>
        <ViewerApp joinCode={linked.code} onUnlink={unlink} onClosed={onClosed} />
        {noticeOn && (
          <div class="pv-notice" role="status">
            <span>Linked to the presenter in this browser.</span>
            <button type="button" class="pv-notice-button" onClick={unlink}>Unlink</button>
          </div>
        )}
      </>
    );
  }

  if (phase === 'setup') {
    return <ScreenSetup pairCode={pairCode} isFullscreen={isFullscreen} onFullscreen={toggle} />;
  }

  // checking / lobby probe: a blank wall, never a flash of the setup screen.
  return <div class="pv-root"><div class="pv-safe"><div class="pv-lobby" /></div></div>;
}

function ScreenSetup(props: {
  pairCode: string | null;
  isFullscreen: boolean;
  onFullscreen(): void;
}): preact.JSX.Element {
  const svg = useMemo(() => (props.pairCode ? qrSvg(buildPairLink(props.pairCode)) : null), [props.pairCode]);
  return (
    <div class="pv-root">
      <div class="pv-safe">
        <div class="pv-lobby pv-setup">
          <h1 class="pv-setup-title">Connect a controller</h1>
          {svg ? (
            <div class="pv-lobby-qr pv-setup-qr" role="img" aria-label="Pairing QR code" dangerouslySetInnerHTML={{ __html: svg }} />
          ) : (
            <div class="pv-lobby-qr pv-lobby-qr--pending" role="img" aria-label="Getting a pairing code">
              <span>Getting a code&hellip;</span>
            </div>
          )}
          <p class="pv-lobby-code pv-setup-code">{props.pairCode ? formatPairCode(props.pairCode) : ' '}</p>
          <p class="pv-lobby-hint pv-setup-steps">
            On your phone or laptop open {window.location.host}, choose Presenter, then Controller, and enter this code.
          </p>
          {props.isFullscreen ? null : (
            <button type="button" class="pv-lobby-button" onClick={props.onFullscreen}>
              Enter fullscreen
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
