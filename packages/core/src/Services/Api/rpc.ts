import { ServiceError, isServiceErrorCode, type ServiceErrorCode } from './ServiceError';
import type { Remote } from './types';

/** Worker envelope. Pure data, structured-clone safe. */
export type RpcRequest = { id: number; svc: string; op: string; args: unknown[] };
export type RpcErrorBody = { code: ServiceErrorCode | 'internal'; message: string };
export type RpcResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: RpcErrorBody };

type AnyServices = Record<string, unknown>;

const OBJECT_PROTO_KEYS = new Set(Object.getOwnPropertyNames(Object.prototype));

function errorBody(e: unknown): RpcErrorBody {
  if (e instanceof ServiceError) return { code: e.code, message: e.message };
  return { code: 'internal', message: e instanceof Error ? e.message : String(e) };
}

/**
 * Run one request against a services object (registry's `Services`). Never throws: every failure
 * comes back as an `ok: false` response. Only functions reachable on the service (own or via its
 * class prototype, but not Object.prototype members) can be called, and never `constructor` or
 * names starting with `_`.
 */
export function dispatch<S extends object>(services: S, req: RpcRequest): RpcResponse {
  const id = req?.id;
  try {
    return { id, ok: true, value: invoke(services, req) };
  } catch (e) {
    return { id, ok: false, error: errorBody(e) };
  }
}

/**
 * Like `dispatch`, but awaits the operation's result (a Promise, or any thenable) before replying,
 * so async services can be called across the worker boundary. A rejected promise comes back as an
 * `ok: false` response, the same as a thrown error. Never throws.
 */
export async function dispatchAsync<S extends object>(services: S, req: RpcRequest): Promise<RpcResponse> {
  const id = req?.id;
  try {
    const value = await invoke(services, req);
    return { id, ok: true, value };
  } catch (e) {
    return { id, ok: false, error: errorBody(e) };
  }
}

/** Validate the request and call the operation. Throws for unknown or unsafe targets. */
function invoke<S extends object>(services: S, req: RpcRequest): unknown {
  const { svc, op } = req;
  const args = Array.isArray(req.args) ? req.args : [];
  if (typeof svc !== 'string' || !Object.prototype.hasOwnProperty.call(services, svc)) {
    throw new Error(`Unknown service: ${String(svc)}`);
  }
  const target = (services as AnyServices)[svc] as Record<string, unknown> | null | undefined;
  const callable =
    typeof op === 'string' &&
    target != null &&
    !OBJECT_PROTO_KEYS.has(op) &&
    !op.startsWith('_') &&
    op in target &&
    typeof target[op] === 'function';
  if (!callable) {
    throw new Error(`Unknown operation: ${String(svc)}.${String(op)}`);
  }
  return (target[op] as (...a: unknown[]) => unknown).apply(target, args);
}

/** Turn a response back into a value, or throw (ServiceError for known codes, Error for internal). */
export function unwrap(res: RpcResponse): unknown {
  if (res.ok) return res.value;
  if (res.error.code !== 'internal' && isServiceErrorCode(res.error.code)) {
    throw new ServiceError(res.error.code, res.error.message);
  }
  throw new Error(res.error.message);
}

/**
 * UI-side proxy: `remote<CommentaryService>(call, 'commentary').getCommentary(...)` calls
 * `call('commentary', 'getCommentary', args)`. `then` and symbols are not treated as operations,
 * so the proxy can be returned from async functions.
 */
export function remote<T>(
  call: (svc: string, op: string, args: unknown[]) => Promise<unknown>,
  svc: string,
): Remote<T> {
  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (typeof prop !== 'string' || prop === 'then') return undefined;
        return (...args: unknown[]) => call(svc, prop, args);
      },
    },
  ) as Remote<T>;
}
