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
import { buildPairLink, formatPairCode, readScreenCode, requestScreenCode, SCREEN_LINK_KEY } from './screenLink';
import { openLobby, type Lobby } from './transport/lobbyChannel';

const UNLINKED_KEY = 'present-screen-unlinked';
/** How long to wait for a controller tab in this browser to answer `who-is-there`. */
export const LOBBY_WAIT_MS = 600;
export const NOTICE_MS = 6000;
export const CLOSED_BACK_MS = 5000;
const POLL_MS = 2000;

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

async function sessionExists(code: string): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE}/api/present/j/${encodeURIComponent(code)}/state`);
    return response.status === 200;
  } catch {
    return false;
  }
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
  phaseRef.current = phase;
  const { isFullscreen, toggle } = useFullscreen();

  if (!lobbyRef.current) lobbyRef.current = openLobby();

  useEffect(() => () => lobbyRef.current?.close(), []);

  const follow = useCallback((code: string, notice: boolean) => {
    writeRemembered(code);
    setLinked({ code, notice });
    setNoticeOn(notice);
    setPhase('linked');
    lobbyRef.current?.post({ type: 'screen-linked', screenId, joinCode: code });
  }, [screenId]);

  const backToSetup = useCallback((code: string | null) => {
    if (code) rememberUnlinked(code);
    writeRemembered(null);
    setLinked(null);
    setNoticeOn(false);
    setPairCode(null);
    setPhase('setup');
    setRound(r => r + 1);
  }, []);

  const unlink = useCallback(() => {
    const code = linked?.code ?? null;
    if (code) lobbyRef.current?.post({ type: 'screen-unlinked', screenId, joinCode: code });
    backToSetup(code);
  }, [linked, screenId, backToSetup]);

  // Boot: ?join=<code>, then the remembered link, then same-browser controllers.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const direct = new URLSearchParams(window.location.search).get('join');
      if (direct) {
        follow(direct.trim(), false);
        return;
      }
      const remembered = readRemembered();
      if (remembered) {
        if (await sessionExists(remembered)) {
          if (!cancelled) follow(remembered, false);
          return;
        }
        writeRemembered(null);
        if (cancelled) return;
      }
      setPhase('lobby');
      lobbyRef.current?.post({ type: 'who-is-there' });
      await new Promise(resolve => setTimeout(resolve, LOBBY_WAIT_MS));
      // A controller-here during the wait has already moved the phase on.
      if (!cancelled && phaseRef.current === 'lobby') setPhase('setup');
    })();
    return () => { cancelled = true; };
  }, [follow]);

  // While not linked: a controller in this browser links us automatically.
  useEffect(() => {
    if (phase === 'linked' || phase === 'checking') return;
    const lobby = lobbyRef.current;
    return lobby?.subscribe(message => {
      if (message.type === 'controller-here') {
        if (readUnlinked().includes(message.joinCode)) return;
        follow(message.joinCode, true);
      } else if (message.type === 'who-is-there' && phaseRef.current === 'setup') {
        lobby.post({ type: 'screen-waiting', screenId, pairCode: pairCodeRef.current ?? undefined });
      }
    });
  }, [phase, follow, screenId]);
  const pairCodeRef = useRef<string | null>(null);
  pairCodeRef.current = pairCode;

  // Setup: get a pairing code and watch for a controller to claim it.
  useEffect(() => {
    if (phase !== 'setup') return;
    let cancelled = false;
    let code: string | null = null;
    let busy = false;

    const fresh = async (): Promise<void> => {
      const made = await requestScreenCode();
      if (cancelled) return;
      if (!made) {
        code = null;
        setPairCode(null);
        return; // the next tick tries again
      }
      code = made.pairCode;
      setPairCode(code);
      lobbyRef.current?.post({ type: 'screen-waiting', screenId, pairCode: code });
    };
    const tick = async (): Promise<void> => {
      if (busy) return;
      busy = true;
      try {
        if (!code) {
          await fresh();
          return;
        }
        const result = await readScreenCode(code);
        if (cancelled) return;
        if (result === null) await fresh(); // expired or the server restarted
        else if (result.status === 'linked') follow(result.joinCode, false);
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
