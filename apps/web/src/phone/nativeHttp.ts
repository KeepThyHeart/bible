/**
 * Native HTTP for the phone build. The user-DB worker (where sync runs) cannot reach Capacitor plugins, so it calls the
 * main thread through `hostCall` as host API `native.http`; the main thread answers with `CapacitorHttp` (native
 * stack: no CORS, and cookies are not needed because the phone uses bearer auth).
 *
 * `createNativeHttpHost` is the main-thread side; `createHostFetch` is the worker side, a `fetch`-shaped wrapper.
 * Note: `CapacitorHttp` bypasses the NetGate (safety mode backstop); callers must check the app's own gate first.
 */
import { base64ToBytes, bytesToBase64 } from '../userdb/nativeHost';

export type HostCallFn = (api: 'native.http', method: string, args: unknown[]) => Promise<unknown>;

/** What crosses the bridge. Bodies are base64 so any bytes survive. */
export interface NativeHttpRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyB64?: string;
  timeoutMs?: number;
}
export interface NativeHttpResponse {
  status: number;
  headers: Record<string, string>;
  bodyB64: string;
  url: string;
}

interface CapacitorHttpPlugin {
  request(options: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    data?: string;
    dataType?: 'file' | 'formData';
    responseType?: 'blob' | 'arraybuffer' | 'json' | 'text' | 'document';
    connectTimeout?: number;
    readTimeout?: number;
  }): Promise<{ status: number; headers?: Record<string, string>; data?: unknown; url?: string }>;
}

/** Main-thread side: `request(req)` -> {status, headers, bodyB64, url}. */
export function createNativeHttpHost(http: CapacitorHttpPlugin) {
  return {
    async request(req: NativeHttpRequest): Promise<NativeHttpResponse> {
      const res = await http.request({
        url: req.url,
        method: req.method,
        headers: req.headers,
        ...(req.bodyB64 !== undefined ? { data: req.bodyB64, dataType: 'file' as const } : {}),
        responseType: 'blob', // the plugin returns the body as base64
        ...(req.timeoutMs ? { connectTimeout: req.timeoutMs, readTimeout: req.timeoutMs } : {}),
      });
      const bodyB64 = typeof res.data === 'string' ? res.data : '';
      return { status: res.status, headers: res.headers ?? {}, bodyB64, url: res.url ?? req.url };
    },
  };
}

export function getNativeHttpHost() {
  const plugins = (globalThis as unknown as { Capacitor?: { Plugins?: { CapacitorHttp?: CapacitorHttpPlugin } } }).Capacitor?.Plugins;
  if (!plugins?.CapacitorHttp) throw new Error('CapacitorHttp is not available');
  return createNativeHttpHost(plugins.CapacitorHttp);
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

async function bodyToBase64(body: BodyInit | null | undefined): Promise<string | undefined> {
  if (body === null || body === undefined) return undefined;
  if (typeof body === 'string') return bytesToBase64(new TextEncoder().encode(body));
  if (body instanceof Uint8Array) return bytesToBase64(body);
  if (body instanceof ArrayBuffer) return bytesToBase64(new Uint8Array(body));
  if (body instanceof URLSearchParams) return bytesToBase64(new TextEncoder().encode(body.toString()));
  if (typeof Blob !== 'undefined' && body instanceof Blob) return bytesToBase64(new Uint8Array(await body.arrayBuffer()));
  throw new TypeError('Unsupported request body for native HTTP');
}

/** Worker side: a `fetch` that goes through `hostCall('native.http', 'request')`. */
export function createHostFetch(hostCall: HostCallFn, options: { timeoutMs?: number } = {}): typeof fetch {
  return (async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const req = input instanceof Request ? input : undefined;
    const url = req ? req.url : input instanceof URL ? input.href : String(input);
    const method = (init.method ?? req?.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init.headers ?? req?.headers).forEach((v, k) => { headers[k] = v; });
    let body = init.body;
    if (body === undefined && req && method !== 'GET' && method !== 'HEAD') body = new Uint8Array(await req.arrayBuffer());
    if (init.signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
    const bodyB64 = method === 'GET' || method === 'HEAD' ? undefined : await bodyToBase64(body);
    const res = (await hostCall('native.http', 'request', [
      { url, method, headers, ...(bodyB64 !== undefined ? { bodyB64 } : {}), ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) } satisfies NativeHttpRequest,
    ])) as NativeHttpResponse;
    if (init.signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
    const bytes = res.bodyB64 ? base64ToBytes(res.bodyB64) : new Uint8Array(0);
    const out = new Response(NULL_BODY_STATUS.has(res.status) ? null : (bytes as unknown as BodyInit), { status: res.status, headers: res.headers });
    Object.defineProperty(out, 'url', { value: res.url });
    return out;
  }) as typeof fetch;
}
