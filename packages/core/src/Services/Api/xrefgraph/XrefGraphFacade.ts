import type { VerseId } from '../../../Data/Core/Types';
import type { ICrossReferenceRepository } from '../../../Data/Repositories/ICrossReferenceRepository';
import type { IUserCrossReferenceRepository } from '../../../Data/Repositories/IUserCrossReferenceRepository';
import type { AggregationModule } from '../../StudyOverview/types';
import { XrefGraphService } from '../../XrefGraph/XrefGraphService';
import { XrefGraphIndexBuilder } from '../../XrefGraph/XrefGraphIndexBuilder';
import { filterPairs } from '../../XrefGraph/chapterPairs';
import type {
  BookMatrix,
  ChapterArcs,
  EgoOptions,
  IXrefGraphProvider,
  XrefEdge,
  XrefGraph,
  XrefGraphIndex,
} from '../../XrefGraph/types';
import { ServiceError } from '../ServiceError';
import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';

export interface XrefSource {
  abbreviation: string;
  name: string;
}

const SOURCE_NAME = /^[a-zA-Z0-9_-]{1,100}$/;

/**
 * Validation the web route applies to `/ego` (depth 1|2|3, finite maxNodes, minWeight in 0..1,
 * source names). Throws `invalid_input`. Desktop keeps its own, looser check.
 */
export function checkEgoOptions(opts: EgoOptions): EgoOptions {
  if (![1, 2, 3].includes(opts?.depth)) throw new ServiceError('invalid_input', 'depth must be 1, 2 or 3');
  if (opts.maxNodes !== undefined && !Number.isFinite(opts.maxNodes)) throw new ServiceError('invalid_input', 'Invalid maxNodes');
  if (opts.minWeight !== undefined && !(opts.minWeight >= 0 && opts.minWeight <= 1)) {
    throw new ServiceError('invalid_input', 'minWeight must be between 0 and 1');
  }
  if (opts.sources && !opts.sources.every((s) => SOURCE_NAME.test(s))) throw new ServiceError('invalid_input', 'Invalid sources');
  return opts;
}

/**
 * Cross-reference graph over every installed cross-reference module. The whole-canon index (a
 * scan of ~340k links) is built lazily and cached keyed by the modules' fingerprint, so installing
 * a module rebuilds it and nothing else does.
 *
 * Mirror methods (`getEgoGraph`, `getNeighbours`, `getChapterArcs`, `getBookMatrix`) are the web
 * shape and validate like the web route. Desktop calls the `*For` primitives, which skip that
 * validation and take the user's own-links repository.
 */
export class XrefGraphFacade implements SyncOf<IXrefGraphProvider> {
  private cached: { fingerprint: string; index: XrefGraphIndex } | null = null;

  constructor(private ctx: ServiceContext) {}

  /** Every listed cross-reference module whose repository is open, in host order. */
  modules(): AggregationModule<ICrossReferenceRepository>[] {
    const out: AggregationModule<ICrossReferenceRepository>[] = [];
    for (const mod of this.ctx.modules.list('cross_reference')) {
      const abbreviation = mod.abbreviation || mod.getAbbreviation();
      const repository = this.ctx.modules.repo('crossRef', abbreviation);
      if (repository) out.push({ abbreviation, moduleName: mod.moduleName, repository });
    }
    return out;
  }

  sources(): XrefSource[] {
    return this.modules().map((m) => ({ abbreviation: m.abbreviation, name: m.moduleName }));
  }

  /** The whole-canon index, rebuilt only when the set of installed modules changes. */
  index(): XrefGraphIndex {
    const modules = this.modules();
    const builder = new XrefGraphIndexBuilder();
    const fingerprint = builder.fingerprint(modules);
    if (!this.cached || this.cached.fingerprint !== fingerprint) {
      this.cached = { fingerprint, index: builder.build(modules) };
    }
    return this.cached.index;
  }

  /** Drop the cached index (tests, and after a module is installed or removed). */
  reset(): void {
    this.cached = null;
  }

  // ---- mirror methods (web shape, validated) ----

  getEgoGraph(anchor: VerseId, opts: EgoOptions): XrefGraph {
    return this.egoGraphFor(anchor, checkEgoOptions(opts));
  }

  getNeighbours(verseId: VerseId, limit?: number): XrefEdge[] {
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 500)) {
      throw new ServiceError('invalid_input', 'limit must be between 1 and 500');
    }
    return this.neighboursFor(verseId, limit);
  }

  getChapterArcs(minWeight?: number): ChapterArcs {
    const arcs = this.index().arcs;
    return minWeight && minWeight > 0 ? { ...arcs, pairs: filterPairs(arcs, minWeight) } : arcs;
  }

  getBookMatrix(): BookMatrix {
    return this.index().books;
  }

  // ---- primitives (no validation; optional user repository) ----

  egoGraphFor(anchor: VerseId, opts: EgoOptions, user?: IUserCrossReferenceRepository): XrefGraph {
    return new XrefGraphService(this.modules(), user).getEgoGraph(anchor, opts);
  }

  neighboursFor(verseId: VerseId, limit?: number, user?: IUserCrossReferenceRepository): XrefEdge[] {
    return new XrefGraphService(this.modules(), user).getNeighbours(verseId, limit);
  }
}
