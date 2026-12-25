/**
 * Pure (no `fs`) access to the schemas, with include directives already expanded.
 * Generated data: see `scripts/gen-sql-modules.mjs`. For Node callers that want
 * to read from disk, use `loadSchemaSql`.
 */
import { SCHEMA_SQL } from './generated/schemas';

/** Names of the available schemas, e.g. `'MainDatabase'`. */
export function getSchemaNames(): string[] {
  return Object.keys(SCHEMA_SQL);
}

/** Executable SQL for a schema (file base name under `sql/schemas/initial/`). */
export function getSchemaSql(name: string): string {
  const sql = SCHEMA_SQL[name];
  if (sql === undefined) {
    throw new Error(`Unknown schema "${name}"; available: ${getSchemaNames().join(', ')}`);
  }
  return sql;
}
