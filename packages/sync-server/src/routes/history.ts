/**
 * Server history and purge (0235 section 3 and 13): GET history | DELETE history | POST records/purge. Scoped by the
 * session's account; recovery sessions are refused. Nothing here logs more than a count.
 */
import { Router } from 'express';
import type { Sync } from '@bible/core';
import { ApiHttpError, authOf, handler, requireSession, type ServerContext } from '../http';
import { authFail, authGate } from '../auth/gate';
import { checkKey } from '../auth/verify';
import { enforceLimit } from '../rateLimit';
import * as v from '../auth/validate';

const HEX32 = /^[0-9a-f]{32}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const KINDS: ReadonlySet<string> = new Set(['deleted', 'record', 'activity', 'batch']);
const MAX_PURGE_IDS = 500;
const DEFAULT_HISTORY_LIMIT = 200;

function queryInt(raw: unknown, what: string, fallback: number | undefined, min: number): number | undefined {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) v.bad(`invalid ${what}`);
  const n = Number(raw);
  if (n < min) v.bad(`invalid ${what}`);
  return n;
}

export function historyRoutes(ctx: ServerContext): Router {
  const r = Router();
  const { store, ring } = ctx;

  r.get('/history', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    enforceLimit(ctx.limiter, 'history', account.id);
    const kind = req.query.kind;
    if (typeof kind !== 'string' || !KINDS.has(kind)) v.bad('invalid kind');
    const record = req.query.record;
    const batch = req.query.batch;
    if (kind === 'record' && !(typeof record === 'string' && HEX32.test(record))) v.bad('invalid record');
    if (kind === 'batch' && !(typeof batch === 'string' && HEX16.test(batch))) v.bad('invalid batch');
    const before = queryInt(req.query.before, 'before', undefined, 0);
    const limit = Math.min(queryInt(req.query.limit, 'limit', DEFAULT_HISTORY_LIMIT, 1)!, 1000);
    const out: Sync.HistoryResponse = store.history.page(account.id, {
      kind: kind as Sync.HistoryKind, record: typeof record === 'string' ? record : undefined,
      batch: typeof batch === 'string' ? batch : undefined, before, limit,
    }, ctx.opts.maxPullBytes);
    res.json(out);
  }));

  r.delete('/history', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    const body = v.obj(req.body);
    authGate(ctx, req, account.id);
    if (!checkKey(ring, 'auth', account.id, body.currentAuthKey, account.authHash)) {
      authFail(ctx, req, account.id);
      throw new ApiHttpError(403, 'forbidden', 'Current key is incorrect');
    }
    store.history.clear(account.id);
    store.compact();
    res.status(204).end();
  }));

  // Section 13: the only way a record leaves the server without a tombstone. A user-initiated turn-off sends
  // `currentAuthKey`; follow-up passes use the session alone.
  r.post('/records/purge', requireSession(ctx), handler((req, res) => {
    const { account } = authOf(res);
    const body = v.obj(req.body);
    enforceLimit(ctx.limiter, 'purge', account.id);
    if (body.currentAuthKey !== undefined && body.currentAuthKey !== null) {
      authGate(ctx, req, account.id);
      if (!checkKey(ring, 'auth', account.id, body.currentAuthKey, account.authHash)) {
        authFail(ctx, req, account.id);
        throw new ApiHttpError(403, 'forbidden', 'Current key is incorrect');
      }
    }
    if (!Array.isArray(body.ids)) v.bad('ids must be an array');
    if (body.ids.length > MAX_PURGE_IDS) throw new ApiHttpError(413, 'too_large', `At most ${MAX_PURGE_IDS} ids per call`);
    const ids = new Set<string>();
    for (const id of body.ids as unknown[]) {
      if (typeof id !== 'string' || !HEX32.test(id)) v.bad('invalid record id');
      ids.add(id);
    }
    const out: Sync.PurgeRecordsResponse = store.records.purge(account.id, [...ids]);
    store.compact();
    ctx.opts.log('info', 'sync-server: records purged', { accountId: account.id, count: out.purged });
    res.json(out);
  }));

  return r;
}
