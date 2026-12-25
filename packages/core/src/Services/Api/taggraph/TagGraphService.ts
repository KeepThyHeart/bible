import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';
import type { ITagGraphDataProvider } from '../../../Providers/interfaces';
import type { ITagGraphRepository } from '../../../Data/Repositories/ITagGraphRepository';
import type {
  EntityCategory,
  TagGraphEntity,
  PeopleRelationship,
} from '../../../Data/Models/TagGraph/TagGraphEntity';
import type { EntityTopicLink } from '../../../Data/Models/TagGraph/EntityTopicLink';
import type { GenealogyDatasetDto, IGenealogyDataProvider } from '../../../Genealogy/types';
import type {
  TagGraphEntityData,
  TagGraphEntityDetailData,
  TagGraphAssociationData,
  TagGraphVerseData,
  TagGraphFacetData,
  TagGraphSearchResultData,
  TagGraphTopicLinkData,
} from '../../../Providers/dto';
import { validateEntityCategories } from './categories';

/**
 * Tag graph reads, in the web wire shape (`IDataProviders.tagGraph` / `.genealogy`).
 *
 * `category` is a plain string here on purpose: the web routes pass it through to
 * the repository unvalidated (only `/search` checks it). Hosts that want a check
 * (desktop) validate with `parseEntityCategory` before calling. Caps come from
 * `ctx.limits.maxPage` (web: 200; desktop: none).
 *
 * Desktop primitives (`rawTopicLinks`, `peopleRelationships`, `entityAliases`,
 * `entityForTopic`, `entityByName`) return repository output unchanged.
 */
export class TagGraphService
  implements SyncOf<ITagGraphDataProvider>, SyncOf<IGenealogyDataProvider>
{
  constructor(private readonly ctx: ServiceContext) {}

  private repo(): ITagGraphRepository | null {
    return this.ctx.modules.single('tagGraph');
  }

  /** True when a tag graph database is installed. */
  isAvailable(): boolean {
    return this.repo() !== null;
  }

  // -- ITagGraphDataProvider (web shapes) ------------------------------------

  getEntitiesForVerse(verseId: number): TagGraphEntityData[] {
    const repo = this.repo();
    if (!repo) return [];
    return repo.getEntitiesForVerse(verseId).map(e => ({
      entity_id: e.entityId,
      category: e.category,
      name: e.name,
      notes: e.notes,
      source: e.source,
    }));
  }

  getEntity(category: string, entityId: string): TagGraphEntityDetailData | null {
    const repo = this.repo();
    if (!repo) return null;
    let entity: unknown;
    switch (category) {
      case 'people': entity = repo.getPerson(entityId); break;
      case 'places': entity = repo.getPlace(entityId); break;
      case 'objects': entity = repo.getObject(entityId); break;
      case 'themes': entity = repo.getTheme(entityId); break;
      default: entity = repo.getEntity(entityId, category as EntityCategory); break;
    }
    return (entity ?? null) as TagGraphEntityDetailData | null;
  }

  getAssociations(category: string, entityId: string): TagGraphAssociationData[] {
    const repo = this.repo();
    if (!repo) return [];
    return repo.getAssociationsForEntity(entityId, category as EntityCategory) as unknown as TagGraphAssociationData[];
  }

  getVersesForEntity(category: string, entityId: string): TagGraphVerseData[] {
    const repo = this.repo();
    if (!repo) return [];
    return this.cap(repo.getVersesForEntity(entityId, category as EntityCategory)) as unknown as TagGraphVerseData[];
  }

  getFacets(category: string, entityId: string): TagGraphFacetData[] {
    const repo = this.repo();
    if (!repo) return [];
    return repo.getFacetsForEntity(entityId, category as EntityCategory) as unknown as TagGraphFacetData[];
  }

  /**
   * Typeahead. Unknown categories throw `invalid_input` before any repo access, so a
   * rejected payload never depends on whether the tag graph is built.
   */
  searchEntities(query: string, categories?: string[]): TagGraphSearchResultData[] {
    const cats = categories && categories.length > 0 ? validateEntityCategories(categories) : undefined;
    const repo = this.repo();
    if (!repo) return [];
    if (!query) return [];
    return this.cap(repo.searchEntities(query, cats)) as unknown as TagGraphSearchResultData[];
  }

  /** Topic links enriched with topic names and verse counts from the topical index modules. */
  getTopicLinksForEntity(category: string, entityId: string): TagGraphTopicLinkData[] {
    const repo = this.repo();
    if (!repo) return [];
    const links = repo.getTopicLinksForEntity(entityId, category as EntityCategory);
    return links.map(link => {
      const topicalRepo = this.ctx.modules.repo('topicalIndex', link.sourceModule);
      let topicName: string | undefined;
      let sourceName: string | undefined;
      let verseCount: number | undefined;
      if (topicalRepo) {
        const topic = topicalRepo.getTopic(link.topicId);
        topicName = topic?.name;
        verseCount = topicalRepo.getRecursiveVerseCount(link.topicId);
        const info = topicalRepo.getModuleInfo();
        sourceName = info?.fullName ?? link.sourceModule;
      }
      return {
        entity_id: link.entityId,
        entity_category: link.entityCategory,
        source_module: link.sourceModule,
        topic_id: link.topicId,
        match_type: link.matchType,
        topic_name: topicName,
        source_name: sourceName,
        verse_count: verseCount,
      };
    });
  }

  // -- IGenealogyDataProvider --------------------------------------------------

  /** The whole genealogy dataset (task 0067); null when no tag graph database. */
  getDataset(_module?: string): GenealogyDatasetDto | null {
    const repo = this.repo();
    if (!repo) return null;
    return repo.getGenealogyDataset('genealogy');
  }

  // -- Reverse lookups and desktop primitives (repository output, unchanged) ---

  /** Reverse lookup topic -> entity; undefined when none. Web sends the value as is. */
  entityForTopic(sourceModule: string, topicId: number): TagGraphEntity | undefined {
    return this.repo()?.getEntityForTopic(sourceModule, topicId);
  }

  entityByName(name: string): TagGraphEntity | undefined {
    return this.repo()?.getEntityByName(name);
  }

  peopleRelationships(personId: string): PeopleRelationship[] {
    return this.repo()?.getPeopleRelationships(personId) ?? [];
  }

  entityAliases(entityId: string, category: EntityCategory): string[] {
    return this.repo()?.getEntityAliases(entityId, category) ?? [];
  }

  /** Typeahead with no query/category checks and no cap: repository output as is (desktop). */
  rawSearch(query: string, categories?: EntityCategory[]): TagGraphEntity[] {
    return this.repo()?.searchEntities(query, categories) ?? [];
  }

  /** Un-enriched topic links, optionally for one source module (desktop). */
  rawTopicLinks(entityId: string, category: EntityCategory, sourceModule?: string): EntityTopicLink[] {
    return this.repo()?.getTopicLinksForEntity(entityId, category, sourceModule) ?? [];
  }

  private cap<T>(rows: T): T {
    const max = this.ctx.limits.maxPage;
    return max !== undefined && Array.isArray(rows) ? (rows.slice(0, max) as unknown as T) : rows;
  }
}
