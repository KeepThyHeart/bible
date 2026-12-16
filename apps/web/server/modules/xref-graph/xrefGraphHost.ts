import { XrefGraphFacade } from '../../core.js';
import type { DatabaseManager } from '../../DatabaseManager.js';
import { webServiceContext } from '../../services.js';

export { XrefGraphFacade };

/**
 * The cross-reference graph service over every installed cross-reference module (core
 * `XrefGraphFacade`). The web server has no user database, so the graph here is modules only.
 * The facade builds the whole-canon index lazily and caches it keyed by the modules' fingerprint.
 */
export function createXrefGraphFacade(
  db: Pick<DatabaseManager, 'getModuleMetadataRepo' | 'getCrossRefRepo'>,
): XrefGraphFacade {
  return new XrefGraphFacade(webServiceContext(db as DatabaseManager));
}
