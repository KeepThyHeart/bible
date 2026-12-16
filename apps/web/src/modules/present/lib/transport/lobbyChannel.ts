/**
 * Same-browser discovery between a waiting screen and a controller tab
 * (design 4b/4c): `BroadcastChannel('kth-present:lobby')`.
 *
 * It carries join codes only, never a control token, so a message on it is
 * worth no more than the viewer link. Guarded like `localChannel.ts`: with no
 * BroadcastChannel it degrades to a lobby nobody answers.
 */

export type LobbyMessage =
  | { type: 'screen-waiting'; screenId: string; pairCode?: string }
  | { type: 'screen-linked'; screenId: string; joinCode: string }
  | { type: 'screen-unlinked'; screenId: string; joinCode: string }
  | { type: 'controller-here'; joinCode: string }
  | { type: 'who-is-there' };

export interface Lobby {
  post(m: LobbyMessage): void;
  subscribe(fn: (m: LobbyMessage) => void): () => void;
  close(): void;
}

const LOBBY_NAME = 'kth-present:lobby';

const NOOP_LOBBY: Lobby = {
  post() { /* No channel: nobody to tell. */ },
  subscribe() { return () => { /* Nothing was subscribed. */ }; },
  close() { /* Nothing to close. */ },
};

const TYPES = new Set(['screen-waiting', 'screen-linked', 'screen-unlinked', 'controller-here', 'who-is-there']);

function isLobbyMessage(value: unknown): value is LobbyMessage {
  return typeof value === 'object' && value !== null && TYPES.has((value as { type?: unknown }).type as string);
}

/** Open the lobby. Never throws. */
export function openLobby(): Lobby {
  if (typeof BroadcastChannel === 'undefined') return NOOP_LOBBY;

  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(LOBBY_NAME);
  } catch {
    return NOOP_LOBBY;
  }

  let closed = false;
  return {
    post(m) {
      if (closed) return;
      try {
        channel.postMessage(m);
      } catch {
        // Discovery is a convenience; pairing by code still works.
      }
    },
    subscribe(fn) {
      const handler = (event: MessageEvent<unknown>): void => {
        if (isLobbyMessage(event.data)) fn(event.data);
      };
      channel.addEventListener('message', handler);
      return () => channel.removeEventListener('message', handler);
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        channel.close();
      } catch {
        // Already gone.
      }
    },
  };
}
