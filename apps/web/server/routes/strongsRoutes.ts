import { Router } from 'express';
import type { DatabaseManager } from '../DatabaseManager.js';
import { validateStrongsNumber } from '../utils/validation.js';
import { sendError, ErrorCodes } from '../utils/errorResponse.js';
import { StrongsService } from '../apiServices.js';
import { webServiceContext } from '../services.js';
import { serve } from './serve.js';
import { registerRoute } from './routeRegistry.js';

export function createStrongsRoutes(db: DatabaseManager): Router {
  const router = Router();
  const strongs = new StrongsService(webServiceContext(db));

  router.get('/:number', (req, res): void => {
    if (!validateStrongsNumber(req.params.number)) {
      sendError(res, 400, ErrorCodes.INVALID_PARAM, 'Invalid Strong\'s number format (e.g., G2316, H1234)');
      return;
    }
    void serve(res, () => strongs.getEntry(req.params.number), {
      log: 'Error getting Strong\'s entry:',
      failMessage: 'Failed to get Strong\'s entry',
    });
  });

  return router;
}

registerRoute({
  path: '/api/strongs',
  createRoutes: (deps) => createStrongsRoutes(deps.db),
});
