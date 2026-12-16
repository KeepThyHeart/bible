import type { ServiceContext } from '../ServiceContext';
import { fail } from '../ServiceError';
import type { ISql } from '../../../Data/Core/ISql';
import type { ICommentaryRepository } from '../../../Data/Repositories/ICommentaryRepository';
import type { ICrossReferenceRepository } from '../../../Data/Repositories/ICrossReferenceRepository';
import type { ITagGraphRepository } from '../../../Data/Repositories/ITagGraphRepository';
import { CommentaryAggregationService } from '../../StudyOverview/CommentaryAggregationService';
import { CrossRefAggregationService } from '../../StudyOverview/CrossRefAggregationService';
import { EntityAggregationService } from '../../StudyOverview/EntityAggregationService';
import type { ITopicAggregationService } from '../../StudyOverview/ITopicAggregationService';
import type {
  AggregationModule,
  ChapterCommentaryOverview,
  CrossRefsByVerse,
  EntitiesByVerse,
  TopicsByVerse,
} from '../../StudyOverview/types';

/** The four sections a chapter overview can carry. */
export type StudySection = 'commentary' | 'topics' | 'crossrefs' | 'entities';

/** One cached topic entry, as written by `generate-study-cache.js`. */
export interface CachedStudyTopic {
  id: number;
  n: string;
  /** Ancestor chain as a display string ("Gifts From God > SPIRITUAL"). */
  p?: string;
  /** Ancestors root-first as `[topicId, name, recursiveVerseCount]`. */
  a?: [number, string, number][];
  vc: number;
  src: string;
  sn: string;
  d?: string;
}

/** The web `/api/study/overview/:book/:chapter` payload. */
export interface StudyOverviewWire {
  commentary: unknown;
  topics: Record<string, CachedStudyTopic[]>;
  crossrefs: unknown;
  entities: unknown;
  cached: boolean;
}

/** Everything one aggregation pass needs, built once per process by the host. */
export interface StudyAggregationContext {
  commentaryModules: AggregationModule<ICommentaryRepository>[];
  crossRefModules: AggregationModule<ICrossReferenceRepository>[];
  topicService: ITopicAggregationService;
  tagGraph: ITagGraphRepository | null;
}

/** The sections `compute` fills; a section that was not asked for stays empty. */
export interface ComputedStudyChapter {
  commentary: ChapterCommentaryOverview;
  topics: TopicsByVerse;
  crossrefs: CrossRefsByVerse;
  entities: EntitiesByVerse;
}

interface CacheRow {
  commentary_overview: string;
  topics: string;
  crossrefs: string;
  entities: string;
}

/**
 * Study overview for a chapter.
 *
 * - `readCached` serves the web: one row of a pre-generated `study_cache` table
 *   (over any `ISql`), with ancestor ids back-filled for old caches.
 * - `compute` serves desktop: the live aggregation across installed modules. The
 *   desktop cache DB, fingerprint and file handling stay in the desktop host.
 *
 * The aggregation services are stateless, so `compute` works without a context.
 */
export class StudyOverviewService {
  private readonly commentaryService = new CommentaryAggregationService();
  private readonly crossRefService = new CrossRefAggregationService();
  private readonly entityService = new EntityAggregationService();

  constructor(private readonly ctx: Pick<ServiceContext, 'modules'> | null = null) {}

  /** The payload for a chapter without a cache, or with a cache that has no row. */
  static empty(cached: boolean): StudyOverviewWire {
    return { commentary: [], topics: {}, crossrefs: {}, entities: {}, cached };
  }

  /** Throws `invalid_input` for an out-of-range book or chapter. */
  validateChapter(book: number, chapter: number): void {
    if (!Number.isInteger(book) || book < 1 || book > 66) fail('invalid_input', 'Invalid book number');
    if (!Number.isInteger(chapter) || chapter < 1) fail('invalid_input', 'Invalid chapter number');
  }

  /**
   * One chapter's cached overview, or null when the cache holds no row for it.
   * Rows are parsed as written; topics get their ancestor ids back.
   */
  readCached(sql: ISql, book: number, chapter: number): StudyOverviewWire | null {
    this.validateChapter(book, chapter);
    const row = sql.queryOne<CacheRow>(
      'SELECT commentary_overview, topics, crossrefs, entities FROM study_cache WHERE book = ? AND chapter = ?',
      [book, chapter],
    );
    if (!row) return null;
    const topics = JSON.parse(row.topics) as Record<string, CachedStudyTopic[]>;
    this.backfillAncestorIds(topics);
    return {
      commentary: JSON.parse(row.commentary_overview),
      topics,
      crossrefs: JSON.parse(row.crossrefs),
      entities: JSON.parse(row.entities),
      cached: true,
    };
  }

  /**
   * Live aggregation for one chapter. Sections not in `sections` are returned
   * empty (desktop marks which ones are real through its own `sections` list).
   */
  compute(
    context: StudyAggregationContext,
    book: number,
    chapter: number,
    sections: readonly StudySection[],
  ): ComputedStudyChapter {
    const wanted = new Set<StudySection>(sections);
    return {
      commentary: wanted.has('commentary')
        ? this.commentaryService.getChapterOverview(book, chapter, context.commentaryModules)
        : [],
      topics: wanted.has('topics') ? context.topicService.getChapterTopics(book, chapter) : {},
      crossrefs: wanted.has('crossrefs')
        ? this.crossRefService.getChapterCrossRefs(book, chapter, context.crossRefModules)
        : {},
      entities: wanted.has('entities')
        ? this.entityService.getChapterEntities(book, chapter, context.tagGraph)
        : {},
    };
  }

  /**
   * Give id-less ancestors their ids back.
   *
   * `a` (ancestor ids) was added to the cache format after `p` (the pre-joined
   * display string). A cache generated before that carries `p` only, and the
   * client cannot invent the ids: a name identifies nothing (hundreds of Nave's
   * topics are called "History of"), so the breadcrumb would render every
   * ancestor as dead text. Resolve the chain from the topical module instead.
   * Modern caches already carry `a`, so the loop is two property checks per
   * topic. An ancestor whose module is not installed stays id-less on purpose.
   */
  private backfillAncestorIds(topicsByVerse: Record<string, CachedStudyTopic[]>): void {
    if (!this.ctx) return;
    const chains = new Map<string, [number, string, number][]>();
    for (const topics of Object.values(topicsByVerse)) {
      for (const topic of topics) {
        if (topic.a || !topic.p) continue;
        const key = `${topic.src}:${topic.id}`;
        let chain = chains.get(key);
        if (!chain) {
          const repo = this.ctx.modules.repo('topicalIndex', topic.src);
          chain = repo
            ? repo.getParentChain(topic.id).flatMap((ancestor): [number, string, number][] =>
                ancestor.topicId === undefined
                  ? []
                  : [[ancestor.topicId, ancestor.name, repo.getRecursiveVerseCount(ancestor.topicId)]],
              )
            : [];
          chains.set(key, chain);
        }
        if (chain.length > 0) topic.a = chain;
      }
    }
  }
}
