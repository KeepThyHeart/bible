import { createRequire } from 'module';
import type { XrefGraphFacade as XrefGraphFacadeType, checkEgoOptions as checkEgoOptionsType } from '@bible/core/Services/Api/xrefgraph/XrefGraphFacade';
import type { DatabaseManager } from '../../DatabaseManager.js';
import { webServiceContext } from '../../services.js';

// TODO(coordinator): once core.ts re-exports XrefGraphFacade, import it from '../../core.js' instead.
const facadeModule = createRequire(import.meta.url)('@bible/core/Services/Api/xrefgraph/XrefGraphFacade') as {
  XrefGraphFacade: typeof XrefGraphFacadeType;
  checkEgoOptions: typeof checkEgoOptionsType;
};

export const XrefGraphFacade = facadeModule.XrefGraphFacade;
export type XrefGraphFacade = XrefGraphFacadeType;

/**
 * The cross-reference graph service over every installed cross-reference module (core
 * `XrefGraphFacade`). The web server has no user database, so the graph here is modules only.
 * The facade builds the whole-canon index lazily and caches it keyed by the modules' fingerprint.
 */
export function createXrefGraphFacade(
  db: Pick<DatabaseManager, 'getModuleMetadataRepo' | 'getCrossRefRepo'>,
): XrefGraphFacadeType {
  return new XrefGraphFacade(webServiceContext(db as DatabaseManager));
}
