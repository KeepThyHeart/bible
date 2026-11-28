/**
 * The sync API router, mounted by the host at SYNC_API_PREFIX. It carries its own JSON parser (push bodies are
 * up to 8 MiB, above the host's global limit), the CSRF Origin check, the per-IP rate limit, then the route
 * modules, then a JSON error handler.
 */
import express, { Router } from 'express';
import { clientIp, errorHandler, handler, originCheck, sendError, type ServerContext } from './http';
import { enforceLimit } from './rateLimit';
import { accountRoutes } from './routes/account';
import { recordRoutes } from './routes/records';
import { deviceRoutes } from './routes/devices';
import { privacyRoutes } from './routes/privacy';
import { emailFlowRoutes } from './routes/emailFlows';
import { identityRoutes } from './routes/identity';
import { historyRoutes } from './routes/history';

export function buildRouter(ctx: ServerContext): Router {
  const r = Router();
  // Responses carry keys and account data: never cache, never sniff.
  r.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  r.use(handler((req, _res, next) => {
    enforceLimit(ctx.limiter, 'ipAll', clientIp(req));
    next();
  }));
  r.use(originCheck(ctx));
  // Small bodies everywhere; only the record push may be large (auth routes never need MBs).
  const smallJson = express.json({ limit: 64 * 1024, strict: true });
  const pushJson = express.json({ limit: ctx.opts.maxPushBodyBytes, strict: true });
  r.use((req, res, next) => (req.path === '/push' ? pushJson : smallJson)(req, res, next));

  r.use(emailFlowRoutes(ctx));   // POST verify-email, resend-verification, reset, reset/check, reset/restore, reset/confirm
  r.use(accountRoutes(ctx));
  r.use(identityRoutes(ctx));    // POST|DELETE account/email, PUT account/username, PUT account/profile
  r.use(recordRoutes(ctx));      // GET changes, POST push
  r.use(historyRoutes(ctx));     // GET|DELETE history, POST records/purge
  r.use(deviceRoutes(ctx));      // GET devices, DELETE devices/:id
  r.use(privacyRoutes(ctx));     // GET export, DELETE account

  r.use((_req, res) => sendError(res, 404, 'not_found'));
  r.use(errorHandler(ctx));
  return r;
}
