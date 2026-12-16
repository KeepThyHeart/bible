/**
 * Pure (no `fs`) access to the migration sequence, from generated data
 * (`scripts/gen-sql-modules.mjs`). For Node callers reading a directory, use
 * `loadMigrationsFromDirectory`.
 */
import { MIGRATION_SOURCES } from '../Schema/generated/migrations';
import { parseMigration } from './MigrationParser';
import type { MigrationScript, MigrationTarget } from './MigrationTypes';

/**
 * Parsed migrations ordered by version. With `kind`, only those aimed at that
 * database or at `'both'`; without it, all of them.
 */
export function getMigrations(kind?: MigrationTarget): MigrationScript[] {
  const scripts: MigrationScript[] = [];
  for (const { version, name, source } of MIGRATION_SOURCES) {
    const parsed = parseMigration(source, `${version}_${name}.sql`);
    if (kind !== undefined && parsed.target !== kind && parsed.target !== 'both') continue;
    const script: MigrationScript = { version, name, target: parsed.target, source };
    if (parsed.description !== undefined) script.description = parsed.description;
    scripts.push(script);
  }
  return scripts;
}
