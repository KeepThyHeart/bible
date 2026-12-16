import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { generate } from '../../../scripts/gen-sql-modules.mjs';
import { loadSchemaSql } from './loadSchemaSql';
import { getSchemaNames, getSchemaSql } from './getSchemaSql';
import { getMigrations } from '../Migration/getMigrations';
import { loadMigrationsFromDirectory } from '../Migration/loadMigrations';

const coreDir = path.resolve(__dirname, '../../..');
const schemasDir = path.join(coreDir, 'sql/schemas/initial');
const migrationsDir = path.join(coreDir, 'sql/migrations');

describe('generated SQL modules', () => {
  const names = fs.readdirSync(schemasDir).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4));

  it('covers every schema file', () => {
    expect(getSchemaNames().sort()).toEqual(names.sort());
  });

  it.each(names)('getSchemaSql(%s) equals loadSchemaSql output', (name) => {
    expect(getSchemaSql(name)).toBe(loadSchemaSql(path.join(schemasDir, `${name}.sql`)));
  });

  it('rejects an unknown schema', () => {
    expect(() => getSchemaSql('Nope')).toThrow(/Unknown schema/);
  });

  it('getMigrations matches loadMigrationsFromDirectory', () => {
    const strip = (s: { version: string; name: string; target: string; source: string }) =>
      ({ version: s.version, name: s.name, target: s.target, source: s.source });
    expect(getMigrations().map(strip)).toEqual(loadMigrationsFromDirectory(migrationsDir).map(strip));
  });

  it('generated files are up to date (run: node scripts/gen-sql-modules.mjs)', () => {
    const files = generate() as Record<string, string>;
    for (const [name, content] of Object.entries(files)) {
      const actual = fs.readFileSync(path.join(__dirname, 'generated', name), 'utf8');
      expect(actual, `${name} is stale`).toBe(content);
    }
  });
});
