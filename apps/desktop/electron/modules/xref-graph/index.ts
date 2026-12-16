import type { XrefGraphIndex, EgoOptions, VerseId } from '@bible/core';
// TODO(coordinator): import from '@bible/core' once the Services/Api barrel line for xrefgraph lands.
import { XrefGraphFacade } from '@bible/core/Services/Api/xrefgraph/XrefGraphFacade';
import { desktopServiceContext } from '../../services/coreServices';
import { getSharedModuleMetadataRepo } from '../../services/sharedMainDb';
import { IpcKnownError } from '../../ipc/result';
import { validateVerseId } from '../../utils/validation';
import { ensureXrefRepository } from '../../ipc/crossReferenceHandlers';
import { getUserXrefRepoForLinks } from '../../ipc/studyHandlers';
import type { FeatureMainModule } from '../FeatureMainModule';

/**
 * Main-process half of the Cross-ref graph feature module (tasks 0068, 0126). Channels are
 * `module:xref-graph:<method>` (see `FeatureMainModule`); the renderer side is
 * `src/ui/modules/xref-graph/xrefGraphProvider.ts`.
 *
 * Cross-reference graph IPC (task 0068): ego graphs and ranked neighbours from every installed
 * cross-reference module plus the user's own links, and the whole-canon index for the arc view.
 * The index is a scan of ~340k links, built on first use and kept in memory keyed by the modules'
 * fingerprint, so installing a module rebuilds it and nothing else does.
 */

/** Open every installed cross-reference module (async), so the sync facade finds them loaded. */
async function ensureModules(): Promise<void> {
  for (const mod of getSharedModuleMetadataRepo().getByType('cross_reference')) {
    await ensureXrefRepository(mod.abbreviation || mod.getAbbreviation());
  }
}

// One facade for the main process: it caches the index by the installed modules' fingerprint.
let facade: XrefGraphFacade | null = null;
function getFacade(): XrefGraphFacade {
  return (facade ??= new XrefGraphFacade(desktopServiceContext()));
}

async function getIndex(): Promise<XrefGraphIndex> {
  await ensureModules();
  return getFacade().index();
}

function checkOptions(opts: EgoOptions): EgoOptions {
  if (![1, 2, 3].includes(opts?.depth)) throw new IpcKnownError('invalid_input', 'depth must be 1, 2 or 3');
  if (opts.minWeight !== undefined && !(opts.minWeight >= 0 && opts.minWeight <= 1)) {
    throw new IpcKnownError('invalid_input', 'minWeight must be between 0 and 1');
  }
  return {
    depth: opts.depth,
    maxNodes: typeof opts.maxNodes === 'number' ? opts.maxNodes : undefined,
    minWeight: opts.minWeight,
    sources: Array.isArray(opts.sources) ? opts.sources.filter(s => typeof s === 'string') : undefined,
    includeUser: opts.includeUser,
  };
}

const xrefGraphMainModule: FeatureMainModule = {
  id: 'xref-graph',
  registerIpc(ipc) {
    ipc.handle('getEgoGraph', async (anchor: VerseId, opts: EgoOptions) => {
      validateVerseId(anchor);
      await ensureModules();
      return getFacade().egoGraphFor(anchor, checkOptions(opts), getUserXrefRepoForLinks());
    });

    ipc.handle('getNeighbours', async (verseId: VerseId, limit?: number) => {
      validateVerseId(verseId);
      await ensureModules();
      return getFacade().neighboursFor(
        verseId,
        typeof limit === 'number' && limit > 0 ? Math.min(limit, 500) : undefined,
        getUserXrefRepoForLinks(),
      );
    });

    ipc.handle('getBookMatrix', async () => (await getIndex()).books);

    // Structured clone carries the typed arrays as they are.
    ipc.handle('getChapterArcs', async () => (await getIndex()).arcs);
  },
  close() {
    resetXrefGraphIndex();
  },
};

export default xrefGraphMainModule;

/** Drop the cached index (tests, and after a module is installed or removed). */
export function resetXrefGraphIndex(): void {
  facade?.reset();
}
