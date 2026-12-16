import type { ITopicalDataProvider } from '../../../Providers/interfaces';
import type {
  TopicChildData,
  TopicDetailData,
  TopicSearchResultData,
  TopicVerseData,
  VerseTopicData,
} from '../../../Providers/dto';
import type { ITopicalIndexRepository } from '../../../Data/Repositories/ITopicalIndexRepository';
import type { Topic } from '../../../Data/Models/TopicalIndex/Topic';
import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';
import type {
  DesktopAlsoIn,
  DesktopTopicChild,
  DesktopTopicDetail,
  DesktopTopicRow,
  DesktopVerseTopic,
} from './types';

interface OpenModule {
  abbreviation: string;
  repo: ITopicalIndexRepository;
}

type Ancestor = { topic_id: number; name: string; verse_count: number; reference_count: number };

const SEARCH_PER_MODULE = 50;

/**
 * Topical index reads. Mirror methods (`getModules`, `getTopicsForVerse`, `getTopic`,
 * `getChildren`, `getVersesForTopic`, `searchTopics`) give the web shape and cap the number of
 * modules by `limits.maxTopicalModules`. The `desktop*` / `*Rows` methods give desktop's shape
 * over every open module, with no cap.
 */
export class TopicalService implements SyncOf<Required<ITopicalDataProvider>> {
  constructor(private ctx: ServiceContext) {}

  /** Every listed module whose repository is open, in host order. */
  private open(): OpenModule[] {
    const out: OpenModule[] = [];
    for (const mod of this.ctx.modules.list('topical_index')) {
      const abbreviation = mod.abbreviation || mod.getAbbreviation();
      const repo = this.ctx.modules.repo('topicalIndex', abbreviation);
      if (repo) out.push({ abbreviation, repo });
    }
    return out;
  }

  private capped(exclude?: readonly string[]): OpenModule[] {
    const skip = new Set(exclude ?? []);
    const mods = this.open().filter((m) => !skip.has(m.abbreviation));
    const cap = this.ctx.limits.maxTopicalModules;
    return cap === undefined ? mods : mods.slice(0, cap);
  }

  private sourceName(m: OpenModule): string {
    return m.repo.getModuleInfo()?.fullName ?? m.abbreviation;
  }

  private ancestors(repo: ITopicalIndexRepository, topic: Topic): Ancestor[] {
    if (!topic.parentTopicId) return [];
    return repo.getParentChain(topic.topicId!).map((t) => ({
      topic_id: t.topicId!,
      name: t.name,
      verse_count: repo.getRecursiveVerseCount(t.topicId!),
      reference_count: repo.getRecursiveReferenceCount(t.topicId!),
    }));
  }

  hasModule(module: string): boolean {
    return this.ctx.modules.repo('topicalIndex', module) !== null;
  }

  // ---- web shape (provider mirror) ----

  getModules(): { abbreviation: string; name: string }[] {
    return this.open().map((m) => ({ abbreviation: m.abbreviation, name: m.repo.getModuleInfo()?.fullName ?? m.abbreviation }));
  }

  getTopicsForVerse(verseId: number, exclude?: string[]): VerseTopicData[] {
    const results: VerseTopicData[] = [];
    for (const m of this.capped(exclude)) {
      const sourceName = this.sourceName(m);
      for (const topic of m.repo.getTopicsByVerse(verseId)) {
        const ancestors = this.ancestors(m.repo, topic);
        results.push({
          topic_id: topic.topicId!,
          parent_topic_id: topic.parentTopicId as number,
          parent_name: ancestors.length > 0 ? ancestors.map((a) => a.name).join(' > ') : undefined,
          ancestors,
          name: topic.name,
          description: topic.description as string,
          source_abbreviation: m.abbreviation,
          source_name: sourceName,
          verse_count: m.repo.getRecursiveVerseCount(topic.topicId!),
          reference_count: m.repo.getRecursiveReferenceCount(topic.topicId!),
        });
      }
    }
    return results;
  }

  /** Null when the module or the topic is missing (use {@link hasModule} to tell them apart). */
  getTopic(module: string, topicId: number): TopicDetailData | null {
    const repo = this.ctx.modules.repo('topicalIndex', module);
    const topic = repo?.getTopic(topicId);
    if (!repo || !topic) return null;
    return {
      topic: {
        topic_id: topic.topicId,
        parent_topic_id: topic.parentTopicId,
        name: topic.name,
        description: topic.description,
        sort_order: topic.sortOrder,
      } as TopicDetailData['topic'],
      children: repo.getChildren(topicId).map((c) => ({
        topic_id: c.topicId!,
        name: c.name,
        description: c.description as string,
        verse_count: repo.getRecursiveVerseCount(c.topicId!),
        reference_count: repo.getRecursiveReferenceCount(c.topicId!),
        child_count: repo.getChildren(c.topicId!).length,
      })),
      parent_chain: repo.getParentChain(topicId).map((p) => ({ topic_id: p.topicId!, name: p.name })),
      verse_count: repo.getRecursiveVerseCount(topicId),
      // `verse_count` expands ranges (a Gen 1:1-5 link counts 5) but the verses call returns one row
      // per link, so the client pages against `reference_count`.
      reference_count: repo.getRecursiveReferenceCount(topicId),
      direct_reference_count: repo.getReferenceCount(topicId),
    };
  }

  getChildren(module: string, topicId: number): TopicChildData[] {
    const repo = this.ctx.modules.repo('topicalIndex', module);
    if (!repo) return [];
    return repo.getChildren(topicId).map((c) => ({
      topic_id: c.topicId!,
      name: c.name,
      description: c.description as string,
      verse_count: repo.getRecursiveVerseCount(c.topicId!),
      reference_count: repo.getRecursiveReferenceCount(c.topicId!),
    }));
  }

  getVersesForTopic(module: string, topicId: number, limit?: number, offset?: number): TopicVerseData[] {
    return this.versesForTopic(module, topicId, limit, offset) ?? [];
  }

  searchTopics(query: string, exclude?: string[]): TopicSearchResultData[] {
    if (!query) return [];
    const perModule = Math.min(SEARCH_PER_MODULE, this.ctx.limits.maxPage ?? SEARCH_PER_MODULE);
    const results: TopicSearchResultData[] = [];
    for (const m of this.capped(exclude)) {
      const sourceName = this.sourceName(m);
      for (const topic of m.repo.searchTopics(query, { limit: perModule })) {
        results.push({
          topic_id: topic.topicId!,
          name: topic.name,
          description: topic.description as string,
          ancestors: this.ancestors(m.repo, topic),
          source_abbreviation: m.abbreviation,
          source_name: sourceName,
          verse_count: m.repo.getRecursiveVerseCount(topic.topicId!),
          reference_count: m.repo.getRecursiveReferenceCount(topic.topicId!),
        });
      }
    }
    return results;
  }

  // ---- desktop primitives ----

  /** Verses for a topic, null when the module is missing. */
  versesForTopic(module: string, topicId: number, limit?: number, offset?: number): TopicVerseData[] | null {
    const repo = this.ctx.modules.repo('topicalIndex', module);
    if (!repo) return null;
    return repo.getRecursiveVersesForTopic(topicId, { limit, offset }).map((v) => ({
      topic_id: v.topicId,
      start_verse_id: v.startVerseId,
      end_verse_id: v.endVerseId,
      context: v.context,
      sort_order: v.sortOrder,
    } as TopicVerseData));
  }

  desktopTopicsForVerse(verseId: number): DesktopVerseTopic[] {
    const results: DesktopVerseTopic[] = [];
    for (const m of this.open()) {
      const sourceName = this.sourceName(m);
      for (const topic of m.repo.getTopicsByVerse(verseId)) {
        const ancestors = topic.parentTopicId
          ? m.repo.getParentChain(topic.topicId!).map((t) => ({
              topic_id: t.topicId!,
              name: t.name,
              verse_count: m.repo.getRecursiveVerseCount(t.topicId!),
            }))
          : [];
        results.push({
          topic_id: topic.topicId,
          parent_topic_id: topic.parentTopicId,
          parent_name: ancestors.length > 0 ? ancestors.map((a) => a.name).join(' > ') : undefined,
          ancestors,
          name: topic.name,
          description: topic.description,
          source_abbreviation: m.abbreviation,
          source_name: sourceName,
          verse_count: m.repo.getRecursiveVerseCount(topic.topicId!),
        });
      }
    }
    return results;
  }

  /** Null when the module is missing or the topic does not exist. */
  desktopTopic(module: string, topicId: number): DesktopTopicDetail | null {
    const repo = this.ctx.modules.repo('topicalIndex', module);
    const topic = repo?.getTopic(topicId);
    if (!repo || !topic) return null;
    return {
      topic: {
        topic_id: topic.topicId,
        parent_topic_id: topic.parentTopicId,
        name: topic.name,
        description: topic.description,
        sort_order: topic.sortOrder,
        metadata: topic.metadata,
      },
      children: repo.getChildren(topicId).map((c) => ({
        topic_id: c.topicId,
        name: c.name,
        description: c.description,
        verse_count: repo.getRecursiveVerseCount(c.topicId!),
        child_count: repo.getChildren(c.topicId!).length,
      })),
      parent_chain: repo.getParentChain(topicId).map((p) => ({ topic_id: p.topicId, name: p.name })),
      verse_count: repo.getRecursiveVerseCount(topicId),
      reference_count: repo.getRecursiveReferenceCount(topicId),
      direct_reference_count: repo.getReferenceCount(topicId),
      source_abbreviation: module,
      source_name: repo.getModuleInfo()?.fullName ?? module,
    };
  }

  desktopChildren(module: string, parentTopicId: number): DesktopTopicChild[] | null {
    const repo = this.ctx.modules.repo('topicalIndex', module);
    if (!repo) return null;
    return repo.getChildren(parentTopicId).map((c) => ({
      topic_id: c.topicId,
      name: c.name,
      description: c.description,
      verse_count: repo.getRecursiveVerseCount(c.topicId!),
    }));
  }

  parentChain(module: string, topicId: number): { topic_id: number | undefined; name: string }[] | null {
    const repo = this.ctx.modules.repo('topicalIndex', module);
    if (!repo) return null;
    return repo.getParentChain(topicId).map((p) => ({ topic_id: p.topicId, name: p.name }));
  }

  /** Search across `sources` (all when undefined); rows carry `parent_path` and `child_count`. */
  desktopSearch(query: string, sources?: string[], limit?: number, offset?: number): DesktopTopicRow[] {
    const results: DesktopTopicRow[] = [];
    for (const m of this.open()) {
      if (sources && !sources.includes(m.abbreviation)) continue;
      const sourceName = this.sourceName(m);
      const topics = m.repo.searchTopics(query, { limit: limit ?? 50, offset });
      const childCounts = m.repo.getChildCounts(topics.map((t) => t.topicId!));
      for (const topic of topics) {
        let parent_path: string | undefined;
        if (topic.parentTopicId) {
          const chain = m.repo.getParentChain(topic.topicId!);
          if (chain.length > 0) parent_path = chain.map((p) => p.name).join(' > ');
        }
        results.push({
          topic_id: topic.topicId,
          parent_topic_id: topic.parentTopicId,
          name: topic.name,
          description: topic.description,
          parent_path,
          source_abbreviation: m.abbreviation,
          source_name: sourceName,
          verse_count: m.repo.getRecursiveVerseCount(topic.topicId!),
          child_count: childCounts.get(topic.topicId!) ?? 0,
        });
      }
    }
    return results;
  }

  desktopBrowse(
    sources?: string[],
    limit?: number,
    offset?: number,
    filter?: string,
    rootsOnly?: boolean,
  ): DesktopTopicRow[] {
    const results: DesktopTopicRow[] = [];
    for (const m of this.open()) {
      if (sources && !sources.includes(m.abbreviation)) continue;
      const sourceName = this.sourceName(m);
      const topics = m.repo.getAllTopicsPaginated({ limit, offset, filter, rootsOnly: rootsOnly === true });
      // One grouped query per page rather than a `getChildren` call per row.
      const childCounts = m.repo.getChildCounts(topics.map((t) => t.topicId!));
      for (const topic of topics) {
        results.push({
          topic_id: topic.topicId,
          parent_topic_id: topic.parentTopicId,
          name: topic.name,
          description: topic.description,
          source_abbreviation: m.abbreviation,
          source_name: sourceName,
          verse_count: m.repo.getRecursiveVerseCount(topic.topicId!),
          child_count: childCounts.get(topic.topicId!) ?? 0,
        });
      }
    }
    return results;
  }

  /** The same topic name in other modules ("Also in"). */
  alsoIn(topicName: string, excludeAbbreviation: string): DesktopAlsoIn[] {
    const results: DesktopAlsoIn[] = [];
    for (const m of this.open()) {
      if (m.abbreviation === excludeAbbreviation) continue;
      const sourceName = this.sourceName(m);
      for (const topic of m.repo.getTopicsByName(topicName)) {
        results.push({
          topic_id: topic.topicId,
          name: topic.name,
          source_abbreviation: m.abbreviation,
          source_name: sourceName,
          verse_count: m.repo.getRecursiveVerseCount(topic.topicId!),
        });
      }
    }
    return results;
  }
}
