/**
 * ExploreRepository over modules built by scripts/explore/build-explore.mjs: a stepped module (the synthetic
 * fixture folder), a module built from the older single-file format, and a module from before round 2 (no step
 * tables, no new columns).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ExploreRepository } from './ExploreRepository';
import { TestSqliteProvider } from '../../__tests__/helpers/TestSqliteProvider';
import { loadSchemaSql } from '../Schema';

const ROOT = resolve(__dirname, '..', '..', '..', '..', '..');
const BUILDER = join(ROOT, 'scripts', 'explore', 'build-explore.mjs');
const SYNTHETIC = join(ROOT, 'scripts', 'explore', 'fixtures', 'synthetic');
const OLD_CONTENT = join(ROOT, 'apps', 'web', 'e2e', 'fixtures', 'explore', 'content.json');
const SCHEMA = join(__dirname, '..', '..', '..', 'sql', 'schemas', 'initial', 'Explore.sql');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

let tmp: string;
const open: TestSqliteProvider[] = [];
const repoOf = (file: string) => { const sql = new TestSqliteProvider(file, { readonly: true }); open.push(sql); return new ExploreRepository(sql); };

function artDir(keys: string[]): string {
  const dir = mkdtempSync(join(tmp, 'art-'));
  for (const k of keys) writeFileSync(join(dir, k), PNG);
  return dir;
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'explore-repo-'));
  mkdirSync(join(tmp, 'out'));
  execFileSync(process.execPath, [BUILDER, '--content', SYNTHETIC, '--limits', join(SYNTHETIC, 'limits.json'),
    '--art', artDir(['fixture-720.png', 'fixture-160.png', 'star-silver-160.png']), '--out', join(tmp, 'out', 'steps.db')], { stdio: 'pipe' });
  execFileSync(process.execPath, [BUILDER, '--content', OLD_CONTENT, '--art', artDir(['e2e-720.png', 'e2e-160.png']), '--out', join(tmp, 'out', 'old-format.db')], { stdio: 'pipe' });
});
afterAll(() => { while (open.length) open.pop()!.close(); rmSync(tmp, { recursive: true, force: true }); });

describe('a stepped module', () => {
  it('reads steps, sizes, stages and step titles into the badge, without any question', () => {
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    expect(repo.hasSteps()).toBe(true);
    const [badge] = repo.getBadges('en');
    const a = badge!.def.sections.find((s) => s.key === 'a')!;
    expect(a.steps!.map((s) => [s.key, s.stage])).toEqual([['lantern-path', 'know'], ['keys', 'verses'], ['check', 'check']]);
    expect(a.steps![0]).toMatchObject({ ranges: [{ start: 1001001, end: 1001004 }], fill: [{ kind: 'blanks', count: 2, help: 'bank' }] });
    expect(a.steps![1]!.fill).toEqual([{ kind: 'blanks', count: 2, help: 'bank', from: 'key' }, { kind: 'blanks', count: 1, help: 'letters', from: 'key' }]);
    expect(a).toMatchObject({ minutes: 9, reviewMinutes: 5, revision: 1, required: true });
    expect(a.activities).toEqual([{ key: 'steps', kind: 'steps', sortOrder: 0 }]);
    expect(badge!.def.levels[0]!.stages!.map((s) => [s.stage, s.minutes, s.mix, s.help, s.needsReviews, s.gapDays])).toEqual([
      [1, 6, 'sections', 'bank', 1, 0], [2, 8, 'mixed', 'letters', 2, 2], [3, 10, 'book', 'none', 3, 2]]);
    expect(badge!.def.levels[1]!.stages).toEqual([{ stage: 1, minutes: 8, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }]);
    expect(badge!.strings.steps['a/lantern-path']).toEqual({ title: 'The lantern path' });
    expect(badge!.strings.sections.a!.title).toBe('The lantern keeper');
    expect(JSON.stringify(badge)).not.toContain('"ask"');
    expect(JSON.stringify(badge)).not.toContain('Who lit the lanterns');
  });

  it('gives one section with its words in the language, then its base language, then none', () => {
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    const en = repo.getSection('kth.fixture', 'a', 'en')!;
    expect(en).toMatchObject({ badge: 'kth.fixture', section: 'a', revision: 1, quotes: [] });
    expect(en.steps.map((s) => s.key)).toEqual(['lantern-path', 'keys', 'check']);
    expect(en.questions).toHaveLength(11);
    const q1 = en.questions[0]!;
    expect(q1).toMatchObject({ key: 'q001', step: 'lantern-path', kind: 'choice', tier: 1, spare: false, data: { verses: [{ start: 1001001, end: 1001001 }] } });
    expect(q1.body).toMatchObject({ ask: 'Who lit the lanterns along the river path?', right: 'Mira the keeper', typed: ['mira', 'mira the keeper', 'the keeper'] });
    expect(en.questions[1]!.data.answer).toBe(false);
    expect(en.questions[2]!.data.itemVerses).toHaveLength(3);
    expect(en.questions[2]!.body!.items).toEqual(['Fills the oil jars', 'Trims every wick', 'Lights the first lantern']);
    expect(repo.getSection('kth.fixture', 'a', 'en-GB')!.questions[0]!.body!.right).toBe('Mira the keeper');
    const de = repo.getSection('kth.fixture', 'a', 'de')!;
    expect(de.questions).toHaveLength(11);
    expect(de.questions.every((q) => q.body === undefined)).toBe(true);
    expect(de.steps).toHaveLength(3);
    const b = repo.getSection('kth.fixture', 'b', 'en')!;
    expect(b.questions.filter((q) => q.spare).map((q) => q.key)).toEqual(['q005']);
  });

  it('is null for an unknown section or badge', () => {
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    expect(repo.getSection('kth.fixture', 'nope', 'en')).toBeNull();
    expect(repo.getSection('kth.other', 'a', 'en')).toBeNull();
  });

  it('shows an older app only an unknown kind: every section has the one `steps` activity', () => {
    const sql = new TestSqliteProvider(join(tmp, 'out', 'steps.db'), { readonly: true });
    open.push(sql);
    expect(sql.queryAll<{ section_key: string; kind: string; n: number }>('SELECT section_key, kind, count(*) AS n FROM explore_activity GROUP BY section_key, kind ORDER BY section_key'))
      .toEqual([{ section_key: 'a', kind: 'steps', n: 1 }, { section_key: 'b', kind: 'steps', n: 1 }]);
  });
});

describe('a module without steps', () => {
  it('built from the older format: no steps, activities as before', () => {
    const repo = repoOf(join(tmp, 'out', 'old-format.db'));
    expect(repo.hasSteps()).toBe(false);
    const badge = repo.getBadges('en')[0]!;
    const s = badge.def.sections.find((x) => x.key === 'word')!;
    expect(s.activities.map((a) => a.kind)).toEqual(['order', 'blanks', 'odd']);
    expect(s.steps).toBeUndefined();
    expect(s.minutes).toBeUndefined();
    expect(badge.def.levels.every((l) => l.stages === undefined)).toBe(true);
    expect(repo.getSection(badge.def.key, 'word', 'en')).toMatchObject({ steps: [], questions: [], revision: 1 });
  });

  it('built before round 2 (no step tables, none of the new columns) still reads', () => {
    const file = join(tmp, 'out', 'legacy.db');
    const sql = new TestSqliteProvider(file);
    open.push(sql);
    sql.exec(loadSchemaSql(SCHEMA));
    sql.exec(`
      DROP TABLE explore_question_text; DROP TABLE explore_question; DROP TABLE explore_step; DROP TABLE explore_review_stage;
      ALTER TABLE explore_section DROP COLUMN minutes; ALTER TABLE explore_section DROP COLUMN review_minutes; ALTER TABLE explore_section DROP COLUMN revision;
      ALTER TABLE explore_quote DROP COLUMN whole;
      INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, license_spdx) VALUES (1, 'u-legacy', 'explore', 'LEG', 'Legacy', 'explore-module', 'CC0-1.0');
      INSERT INTO explore_badge (badge_key, version, sort_order, books, art_key) VALUES ('t.old', 1, 1, '[1]', 'x');
      INSERT INTO explore_group (badge_key, group_key, sort_order) VALUES ('t.old', 'g', 1);
      INSERT INTO explore_section (badge_key, section_key, group_key, sort_order, required) VALUES ('t.old', 's', 'g', 1, 1);
      INSERT INTO explore_range (badge_key, section_key, role, sort_order, verse_start, verse_end) VALUES ('t.old', 's', 'passage', 1, 1001001, 1001010);
      INSERT INTO explore_activity (badge_key, section_key, activity_key, kind, sort_order) VALUES ('t.old', 's', 'blanks', 'blanks', 1);
      INSERT INTO explore_quote (badge_key, section_key, quote_key, verse_id, speaker_key) VALUES ('t.old', 's', 'q', 1001003, 'eve');
      INSERT INTO explore_level (badge_key, level, electives) VALUES ('t.old', 1, 0);`);
    sql.close();
    open.pop();
    const repo = repoOf(file);
    expect(repo.hasSteps()).toBe(false);
    const badge = repo.getBadges('en')[0]!;
    expect(badge.def.sections[0]!.activities).toEqual([{ key: 'blanks', kind: 'blanks', sortOrder: 1 }]);
    expect(badge.def.sections[0]!.steps).toBeUndefined();
    expect(repo.getSection('t.old', 's', 'en')).toMatchObject({ steps: [], questions: [], revision: 1, quotes: [{ key: 'q', speaker: 'eve' }] });
    expect(repo.getQuotes('t.old')).toHaveLength(1);
  });
});
