import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { serve } from '../routes/serve';
import { ServiceError } from '../../../../packages/core/src/Services/Api/ServiceError';
import { ErrorCodes } from '../utils/errorResponse';

function app(fn: () => unknown, opts?: Parameters<typeof serve>[2]) {
  const a = express();
  a.get('/x', (_req, res) => { void serve(res, fn as never, opts); });
  return a;
}

afterEach(() => vi.restoreAllMocks());

describe('serve', () => {
  it('sends the value, with Cache-Control when asked', async () => {
    const res = await request(app(async () => ({ a: 1 }), { cache: 'public, max-age=60' })).get('/x');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ a: 1 });
    expect(res.headers['cache-control']).toBe('public, max-age=60');
  });

  it.each([
    ['invalid_input', 400, ErrorCodes.INVALID_PARAM],
    ['module_not_found', 404, ErrorCodes.MODULE_NOT_FOUND],
    ['not_found', 404, ErrorCodes.NOT_FOUND],
    ['unavailable', 503, ErrorCodes.INTERNAL_ERROR],
  ] as const)('maps ServiceError %s to %i %s', async (code, status, envelope) => {
    const res = await request(app(() => { throw new ServiceError(code, 'boom'); })).get('/x');
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: { code: envelope, message: 'boom' } });
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it('maps a rejected promise too', async () => {
    const res = await request(app(async () => { throw new ServiceError('not_found', 'gone'); })).get('/x');
    expect(res.status).toBe(404);
  });

  it('answers 500 with the route log text for unexpected errors', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app(() => { throw new Error('db on fire'); }, { log: 'Error getting x:', failMessage: 'Failed to get x' })).get('/x');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: ErrorCodes.INTERNAL_ERROR, message: 'Failed to get x' } });
    expect(spy).toHaveBeenCalledWith('Error getting x:', expect.any(Error));
  });

  it('answers 404 with the given code when the value is null', async () => {
    const res = await request(app(() => null, { notFound: ErrorCodes.NOT_FOUND, notFoundMessage: 'No such thing' })).get('/x');
    expect(res.status).toBe(404);
    expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'No such thing' });
  });

  it('sends null as JSON when notFound is not set', async () => {
    const res = await request(app(() => null)).get('/x');
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });
});
