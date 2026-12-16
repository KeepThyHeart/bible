/**
 * Yield to the event loop so queued work (timers, I/O, other messages) can run between chunks.
 *
 * Node and Chromium workers use `setImmediate` where it exists. Browser workers have no
 * `setImmediate`, so they fall back to a `MessageChannel` round trip, which is not clamped to the
 * 4 ms minimum that `setTimeout` gets after nested calls.
 */
// Minimal shapes: core compiles without the DOM lib.
interface MinimalPort { onmessage: ((ev: unknown) => void) | null; postMessage(message: unknown): void }
interface MinimalChannel { port1: MinimalPort; port2: MinimalPort }
let channel: MinimalChannel | null = null;
let pending: Array<() => void> = [];

function viaMessageChannel(): Promise<void> {
  if (!channel) {
    channel = new (globalThis as unknown as { MessageChannel: new () => MinimalChannel }).MessageChannel();
    channel.port1.onmessage = () => {
      const batch = pending;
      pending = [];
      for (const resolve of batch) resolve();
    };
  }
  return new Promise<void>((resolve) => {
    pending.push(resolve);
    channel!.port2.postMessage(null);
  });
}

export function yieldToHost(): Promise<void> {
  if (typeof setImmediate === 'function') {
    return new Promise<void>((resolve) => setImmediate(resolve));
  }
  return viaMessageChannel();
}
