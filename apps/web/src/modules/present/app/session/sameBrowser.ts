import { useEffect, useState } from 'preact/hooks';
import { presentStore } from '../../stores/presentStore';
import { openLobby } from '../../lib/transport/lobbyChannel';

/**
 * Same-browser discovery from the controller's side. While this tab holds a
 * session it tells the other tabs of this browser (`controller-here`), answers
 * `who-is-there`, and reports when a screen tab linked itself to our join code
 * so the Displays tab can say so.
 */
export function watchSameBrowser(onLinked: () => void): () => void {
  const lobby = openLobby();
  let announced: string | null = null;

  const announce = (force = false): void => {
    const code = presentStore.session?.joinCode ?? null;
    if (!code) { announced = null; return; }
    if (!force && announced === code) return;
    announced = code;
    lobby.post({ type: 'controller-here', joinCode: code });
  };

  const off = lobby.subscribe(message => {
    if (message.type === 'who-is-there') announce(true);
    else if (message.type === 'screen-linked' && message.joinCode === presentStore.session?.joinCode) onLinked();
  });
  const offStore = presentStore.subscribe(() => announce());
  announce();

  return () => { off(); offStore(); lobby.close(); };
}

/** True for a few seconds after a screen in this browser linked itself to our session. */
export function useSameBrowserNotice(active: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = watchSameBrowser(() => {
      setShown(true);
      clearTimeout(timer);
      timer = setTimeout(() => setShown(false), 6000);
    });
    return () => { stop(); clearTimeout(timer); };
  }, [active]);
  return shown;
}
