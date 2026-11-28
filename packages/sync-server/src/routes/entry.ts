import type { Request } from 'express';
import { clientIp, type ServerContext } from '../http';
import { enforceLimit } from '../rateLimit';
import * as v from '../auth/validate';

/** Entry point of the unauthenticated account routes: the per-IP limit, then the parsed JSON object. */
export function authEntry(ctx: ServerContext, req: Request): Record<string, unknown> {
  enforceLimit(ctx.limiter, 'ipAuth', clientIp(req));
  return v.obj(req.body);
}
