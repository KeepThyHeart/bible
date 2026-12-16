import { IpcMain } from 'electron';
import log from 'electron-log';
import {
  TagGraphRepository,
  EntityCategory,
  TagGraphEntity,
  PersonEntity,
  PlaceEntity,
  ObjectEntity,
  ThemeEntity,
  PeopleRelationship,
  TagAssociation,
  EntityTopicLink,
  EntityFacet,
  EntityVerse,
  SqliteModuleRepositoryFactory,
  nodeCodecRegistry,
  wrapSqlConnection,
} from '@bible/core';
import type { ICodecRegistry, IModuleRepositoryFactory } from '@bible/core';
import { getDataPath } from '../utils/appPaths';
import { join } from 'path';
import { ipcHandler, IpcKnownError } from './handler-helper';
import { validateString, validatePositiveInt } from '../utils/validation';
import { getModuleDatabaseRegistry } from '../services/ModuleDatabaseRegistry';
import { TagGraphService } from '@bible/core/Services/Api/taggraph/TagGraphService';
import { parseEntityCategory } from '@bible/core/Services/Api/taggraph/categories';
import { desktopServiceContext, registerDesktopSingle } from '../services/coreServices';

/** Whole-dataset DTO (task 0067), derived from the repository so no extra export is needed. */
type GenealogyDatasetDto = ReturnType<TagGraphRepository['getGenealogyDataset']>;

let tagGraphRepo: TagGraphRepository | null = null;

/** Task 0034 (finishing M11): the factory `tagGraphRepo` routes through below. */
const repositoryFactory: IModuleRepositoryFactory = new SqliteModuleRepositoryFactory();
const codecs: ICodecRegistry = nodeCodecRegistry();

function getTagGraphRepository(): TagGraphRepository | null {
  if (tagGraphRepo) return tagGraphRepo;

  const dbPath = join(getDataPath(), 'tag_graph.db');
  const db = getModuleDatabaseRegistry().openByPath(dbPath);
  if (!db) {
    // Tag graph not built yet - graceful degradation
    return null;
  }
  // Factory is typed to hand back `ITagGraphRepository`; the SQLite factory
  // is known to build the concrete `TagGraphRepository` here - a truthful
  // narrowing (matching `DatabaseManager.ts`'s own `asConcreteFactory`).
  tagGraphRepo = repositoryFactory.create(wrapSqlConnection(db), 'tagGraph', codecs) as TagGraphRepository | null;
  if (tagGraphRepo) log.info('Tag graph database loaded:', dbPath);
  return tagGraphRepo;
}

registerDesktopSingle('tagGraph', getTagGraphRepository);

let service: TagGraphService | null = null;
const tagGraph = (): TagGraphService => (service ??= new TagGraphService(desktopServiceContext()));

/**
 * Narrow an arbitrary string to a valid `EntityCategory` or throw a classified
 * `invalid_input` error. Keeps the renderer-facing surface honest without
 * forcing every handler to repeat the check.
 */
function toEntityCategory(value: string, fieldName: string): EntityCategory {
  const cat = parseEntityCategory(value);
  if (cat === null) {
    throw new IpcKnownError(
      'invalid_input',
      `Invalid ${fieldName}: must be one of people, places, objects, themes`
    );
  }
  return cat;
}

export function registerTagGraphHandlers(_ipcMain: IpcMain): void {
  // Get a single entity with full details (category-specific shape when known).
  ipcHandler<
    [string, string],
    TagGraphEntity | PersonEntity | PlaceEntity | ObjectEntity | ThemeEntity | null
  >('tagGraph:getEntity', (entityId, category) => {
    validateString(entityId, 'entityId', 200);
    validateString(category, 'category', 50);
    const cat = toEntityCategory(category, 'category');
    return tagGraph().getEntity(cat, entityId) as
      | TagGraphEntity
      | PersonEntity
      | PlaceEntity
      | ObjectEntity
      | ThemeEntity
      | null;
  });

  // Get associations for an entity
  ipcHandler<[string, string], TagAssociation[]>(
    'tagGraph:getAssociationsForEntity',
    (entityId, category) => {
      validateString(entityId, 'entityId', 200);
      validateString(category, 'category', 50);
      const cat = toEntityCategory(category, 'category');
      return tagGraph().getAssociations(cat, entityId) as unknown as TagAssociation[];
    }
  );

  // Get people relationships (family tree)
  ipcHandler<[string], PeopleRelationship[]>(
    'tagGraph:getPeopleRelationships',
    (personId) => {
      validateString(personId, 'personId', 200);
      return tagGraph().peopleRelationships(personId);
    }
  );

  // Search entities (typeahead)
  ipcHandler<[string, string[] | undefined], TagGraphEntity[]>(
    'tagGraph:searchEntities',
    (query, categories) => {
      validateString(query, 'search query', 500);
      const cats = categories?.map((c) => toEntityCategory(c, 'category'));
      return tagGraph().rawSearch(query, cats);
    }
  );

  // Get aliases for an entity
  ipcHandler<[string, string], string[]>(
    'tagGraph:getEntityAliases',
    (entityId, category) => {
      validateString(entityId, 'entityId', 200);
      validateString(category, 'category', 50);
      const cat = toEntityCategory(category, 'category');
      return tagGraph().entityAliases(entityId, cat);
    }
  );

  // Get topic links for an entity (bridges to Nave's/Torrey's topic_ids)
  ipcHandler<[string, string, string | undefined], EntityTopicLink[]>(
    'tagGraph:getTopicLinksForEntity',
    (entityId, category, sourceModule) => {
      validateString(entityId, 'entityId', 200);
      validateString(category, 'category', 50);
      if (sourceModule !== undefined) {
        validateString(sourceModule, 'sourceModule', 200);
      }
      const cat = toEntityCategory(category, 'category');
      return tagGraph().rawTopicLinks(entityId, cat, sourceModule);
    }
  );

  // Reverse lookup: topic_id -> entity
  ipcHandler<[string, number], TagGraphEntity | null>(
    'tagGraph:getEntityForTopic',
    (sourceModule, topicId) => {
      validateString(sourceModule, 'sourceModule', 200);
      validatePositiveInt(topicId, 'topicId');
      return tagGraph().entityForTopic(sourceModule, topicId) ?? null;
    }
  );

  // Find entity by exact name/alias match (fallback for non-Nave/Torrey sources)
  ipcHandler<[string], TagGraphEntity | null>(
    'tagGraph:getEntityByName',
    (name) => {
      validateString(name, 'name', 500);
      return tagGraph().entityByName(name) ?? null;
    }
  );

  // Get verses for an entity
  ipcHandler<[string, string], EntityVerse[]>(
    'tagGraph:getVersesForEntity',
    (entityId, category) => {
      validateString(entityId, 'entityId', 200);
      validateString(category, 'category', 50);
      const cat = toEntityCategory(category, 'category');
      return tagGraph().getVersesForEntity(cat, entityId) as unknown as EntityVerse[];
    }
  );

  // Get facets for an entity (structural subtopic groups)
  ipcHandler<[string, string], EntityFacet[]>(
    'tagGraph:getFacetsForEntity',
    (entityId, category) => {
      validateString(entityId, 'entityId', 200);
      validateString(category, 'category', 50);
      const cat = toEntityCategory(category, 'category');
      return tagGraph().getFacets(cat, entityId) as unknown as EntityFacet[];
    }
  );

  // Whole genealogy dataset in one read (task 0067); null when no tag graph db.
  ipcHandler<[], GenealogyDatasetDto | null>(
    'tagGraph:getGenealogyDataset',
    () => {
      return tagGraph().getDataset();
    }
  );
}

export function closeTagGraphDb(): void {
  // The DB handle is owned by ModuleDatabaseRegistry; its `closeAll()` runs
  // on `will-quit` in main.ts. We only drop our repo reference here.
  tagGraphRepo = null;
}
