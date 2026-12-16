import { vi } from 'vitest';
import { dispatch } from '@bible/core/browser';
import type { RpcRequest, RpcResponse, WorkerLike } from '../LocalBackendClient';

/** A worker that dispatches in-process, answering asynchronously like postMessage would. */
export function fakeWorker(services: object, opts: { silent?: boolean } = {}): WorkerLike & { sent: RpcRequest[] } {
  const w: WorkerLike & { sent: RpcRequest[] } = {
    sent: [],
    onmessage: null,
    onerror: null,
    postMessage(req) {
      w.sent.push(req);
      if (opts.silent) return;
      const res: RpcResponse = dispatch(services, req);
      queueMicrotask(() => w.onmessage?.({ data: res }));
    },
    terminate: vi.fn(),
  };
  return w;
}

