/**
 * The few core modules the phone backend needs that `@bible/core/browser` does not export yet. They are plain
 * source imports (the same files the browser barrel would re-export, so Vite and vitest see one module instance).
 * Once the coordinator adds the barrel lines listed in r2/requests-L1.md, switch this file to
 * `export { ... } from '@bible/core/browser'` and nothing else changes.
 *
 * Deliberately NOT imported: `SqliteModuleRepositoryFactory` (its default argument pulls in the Node codec set).
 */

export { BibleRepository } from '../../../../packages/core/src/Data/Repositories/BibleRepository';
export { CommentaryRepository } from '../../../../packages/core/src/Data/Repositories/CommentaryRepository';
export { DictionaryRepository } from '../../../../packages/core/src/Data/Repositories/DictionaryRepository';
export { BookRepository } from '../../../../packages/core/src/Data/Repositories/BookRepository';
export { TopicalIndexRepository } from '../../../../packages/core/src/Data/Repositories/TopicalIndexRepository';
export { CrossReferenceRepository } from '../../../../packages/core/src/Data/Repositories/CrossReferenceRepository';
export { TagGraphRepository } from '../../../../packages/core/src/Data/Repositories/TagGraphRepository';
export { TimelineRepository } from '../../../../packages/core/src/Data/Repositories/TimelineRepository';
export { QuizRepository } from '../../../../packages/core/src/Data/Repositories/QuizRepository';
export { ExploreRepository } from '../../../../packages/core/src/Data/Repositories/ExploreRepository';
export { ModuleMetadataRepository } from '../../../../packages/core/src/Data/Repositories/ModuleMetadataRepository';
export { BibleBookRepository } from '../../../../packages/core/src/Data/Repositories/BibleBookRepository';
export { ModuleMetadata } from '../../../../packages/core/src/Data/Models/Main/ModuleMetadata';
export { VerseOfTheDayService } from '../../../../packages/core/src/Services/VerseOfTheDayService';
export { configureSha256Factory } from '../../../../packages/core/src/Data/Format/contentDigest';
export type { Sha256Factory } from '../../../../packages/core/src/Data/Format/contentDigest';
export { resolveModuleCodec } from '../../../../packages/core/src/Data/Access/Codec/resolveModuleCodec';
export { moduleRepositoryTypeFor } from '../../../../packages/core/src/Data/Access/ModuleRepositoryFactory';
export type { ModuleRepositoryByType } from '../../../../packages/core/src/Data/Access/ModuleRepositoryFactory';
export { MODULE_TYPES, normalizeModuleType } from '../../../../packages/core/src/Data/Core/Types';
export type { ModuleType } from '../../../../packages/core/src/Data/Core/Types';
export type { ISql } from '../../../../packages/core/src/Data/Core/ISql';
export type { IBibleBookRepository } from '../../../../packages/core/src/Data/Repositories/IBibleBookRepository';
export type { ICodecRegistry } from '../../../../packages/core/src/Data/Access/Codec/IContentCodec';
// The extension host's RpcRequest/RpcResponse shadow these names in the browser barrel: take the service envelope directly.
export type { RpcRequest, RpcResponse } from '../../../../packages/core/src/Services/Api/rpc';
