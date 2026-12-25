import { dispatch, unwrap } from '@bible/core/browser';

// `@bible/core/browser` also exports the extension host's own RpcRequest/RpcResponse under those names, so the
// service envelope's types are taken from `dispatch` itself.
export type RpcRequest = Parameters<typeof dispatch>[1];
export type RpcResponse = ReturnType<typeof dispatch>;

/** The slice of a Worker the client needs (a fake can stand in for tests). */
export interface WorkerLike {
  postMessage(message: RpcRequest): void;
  onmessage: ((event: { data: RpcResponse }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  terminate?(): void;
}

export interface LocalBackendClientOptions {
  /** Reject a call that has had no answer for this long (default 60 s). */
  timeoutMs?: number;
}

/** Thrown into every pending call when the worker dies or the client is closed. */
export class LocalBackendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalBackendError';
  }
}

/**
 * UI side of the phone's local backend: postMessage with an id map and a timeout. `call` has the shape
 * `remote()` wants, so `remote<CommentaryService>(client.call, 'commentary')` is a typed proxy.
 */
export class LocalBackendClient {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void; timer: ReturnType<typeof setTimeout> }>();
  private readonly timeoutMs: number;
  private closed = false;

  constructor(private readonly worker: WorkerLike, options: LocalBackendClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 60_000;
    worker.onmessage = (e) => this.onResponse(e.data);
    worker.onerror = (e) => this.failAll(new LocalBackendError(e?.message || 'The on-device backend stopped.'));
  }

  /** Bound, so it can be passed straight to `remote()`. */
  readonly call = (svc: string, op: string, args: unknown[]): Promise<unknown> => {
    if (this.closed) return Promise.reject(new LocalBackendError('The on-device backend is closed.'));
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new LocalBackendError(`The on-device backend did not answer ${svc}.${op} in time.`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.worker.postMessage({ id, svc, op, args });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  };

  close(): void {
    this.closed = true;
    this.failAll(new LocalBackendError('The on-device backend is closed.'));
    this.worker.terminate?.();
  }

  private onResponse(res: RpcResponse): void {
    const entry = this.pending.get(res?.id);
    if (!entry) return;
    this.pending.delete(res.id);
    clearTimeout(entry.timer);
    try {
      entry.resolve(unwrap(res));
    } catch (e) {
      entry.reject(e);
    }
  }

  private failAll(err: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }
}

/** Starts the real worker (phone build only; the worker file is `localBackend.worker.ts`). */
export function createWorkerClient(options?: LocalBackendClientOptions): LocalBackendClient {
  const worker = new Worker(new URL('./localBackend.worker.ts', import.meta.url), { type: 'module' });
  return new LocalBackendClient(worker as unknown as WorkerLike, options);
}
