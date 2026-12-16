/**
 * `serve` - runs a core-service call for a route and sends the result.
 *
 * Core services throw `ServiceError` for expected failures. This maps each code
 * to the web API's existing error envelope (see `utils/errorResponse.ts`):
 *
 *   invalid_input    -> 400 INVALID_PARAM
 *   module_not_found -> 404 MODULE_NOT_FOUND
 *   not_found        -> 404 NOT_FOUND
 *   unavailable      -> 503 INTERNAL_ERROR
 *
 * Anything else is logged with the route's own text and answered 500, exactly
 * as the hand-written try/catch blocks did.
 *
 * `ServiceError` is recognised by shape (name + code), not `instanceof`: the
 * server loads `@bible/core` through a CJS bridge (`core.ts`), so a second copy
 * of the class could otherwise be a different identity from the one thrown.
 */
import type { Response } from 'express';
import { sendError, ErrorCodes, type ErrorCode } from '../utils/errorResponse.js';

type ServiceErrorCodeName = 'invalid_input' | 'not_found' | 'module_not_found' | 'unavailable';

export interface ServeOptions {
  /** Sent as `Cache-Control` on success (not on a 404 for `notFound`). */
  cache?: string;
  /** When the callback returns null/undefined, answer 404 with this code instead of sending `null`. */
  notFound?: ErrorCode;
  /** Message for the `notFound` 404. Default: 'Not found'. */
  notFoundMessage?: string;
  /** Text logged with an unexpected error (the route's existing `console.error` text). */
  log?: string;
  /** Message of the 500 envelope for an unexpected error. Default: 'Internal server error'. */
  failMessage?: string;
}

interface ServiceErrorLike extends Error {
  code: ServiceErrorCodeName;
}

const CODES: readonly string[] = ['invalid_input', 'not_found', 'module_not_found', 'unavailable'];

export function isServiceErrorLike(err: unknown): err is ServiceErrorLike {
  return (
    err instanceof Error &&
    err.name === 'ServiceError' &&
    typeof (err as unknown as { code?: unknown }).code === 'string' &&
    CODES.includes((err as unknown as { code: string }).code)
  );
}

/** HTTP status + envelope code for a service error code. */
export function httpForServiceError(code: ServiceErrorCodeName): { status: number; code: ErrorCode } {
  switch (code) {
    case 'invalid_input': return { status: 400, code: ErrorCodes.INVALID_PARAM };
    case 'module_not_found': return { status: 404, code: ErrorCodes.MODULE_NOT_FOUND };
    case 'not_found': return { status: 404, code: ErrorCodes.NOT_FOUND };
    case 'unavailable': return { status: 503, code: ErrorCodes.INTERNAL_ERROR };
  }
}

export async function serve<T>(
  res: Response,
  fn: () => T | Promise<T>,
  options: ServeOptions = {},
): Promise<void> {
  try {
    const value = await fn();
    if (res.headersSent) return;
    if ((value === null || value === undefined) && options.notFound) {
      sendError(res, 404, options.notFound, options.notFoundMessage ?? 'Not found');
      return;
    }
    if (options.cache) res.set('Cache-Control', options.cache);
    res.json(value);
  } catch (error) {
    if (res.headersSent) return;
    if (isServiceErrorLike(error)) {
      const { status, code } = httpForServiceError(error.code);
      sendError(res, status, code, error.message);
      return;
    }
    console.error(options.log ?? 'Unexpected route error:', error);
    sendError(res, 500, ErrorCodes.INTERNAL_ERROR, options.failMessage ?? 'Internal server error');
  }
}
