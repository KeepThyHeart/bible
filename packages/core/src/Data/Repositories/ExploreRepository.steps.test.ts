/**
 * ExploreRepository over modules built by scripts/explore/build-explore.mjs: a stepped module (the synthetic
 * fixture folder), a module built from the older single-file format, and a module from before round 2 (no step
 * tables, no new columns).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sortsOf } from '../../Explore/content';
import { ExploreRepository } from './ExploreRepository';
import { TestSqliteProvider } from '../../__tests__/helpers/TestSqliteProvider';
import { loadSchemaSql } from '../Schema';

const ROOT = resolve(__dirname, '..', '..', '..', '..', '..');
const BUILDER = join(ROOT, 'scripts', 'explore', 'build-explore.mjs');
const SYNTHETIC = join(ROOT, 'scripts', 'explore', 'fixtures', 'synthetic');
const KJV = '11111111-2222-4333-8444-555555555555';
const BSB = '66666666-7777-4888-8999-000000000000';
/** The single-file format before round 2: activities, no steps. */
const OLD_CONTENT = {
  badges: [{
    key: 'kth.e2e', version: 1, books: [43], title: { en: 'John tour (test)' }, art: 'e2e', review: { questions: 4, pass: 3 },
    groups: [{ key: 'early', title: { en: 'Early chapters' } }], levels: [{ level: 1, electives: 0 }],
    sections: [{
      key: 'word', group: 'early', required: true, title: { en: 'The Word' }, passages: [[43001001, 43001018]], keyVerses: [[43001014, 43001014]],
      points: [1, 4, 12].map((n, i) => ({ key: `p${i + 1}`, range: [43001000 + n, 43001000 + n] })), activities: ['order', 'blanks', 'odd'],
    }],
  }],
};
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
  execFileSync(process.execPath, [BUILDER, '--content', SYNTHETIC, '--bible-uuid', `KJV=${KJV}`, '--bible-uuid', `BSB=${BSB}`,
    '--art', artDir(['fixture-720.png', 'fixture-160.png', 'star-silver-160.png']), '--out', join(tmp, 'out', 'steps.db')], { stdio: 'pipe' });
  writeFileSync(join(tmp, 'old.json'), JSON.stringify(OLD_CONTENT));
  execFileSync(process.execPath, [BUILDER, '--content', join(tmp, 'old.json'), '--art', artDir(['e2e-720.png', 'e2e-160.png']), '--out', join(tmp, 'out', 'old-format.db')], { stdio: 'pipe' });
});
afterAll(() => { while (open.length) open.pop()!.close(); rmSync(tmp, { recursive: true, force: true }); });

describe('a stepped module', () => {
  it('reads a classification with its words, and leaves out a card of a part that does not exist', () => {
    const file = join(tmp, 'out', 'sorts.db');
    copyFileSync(join(tmp, 'out', 'steps.db'), file);
    const sql = new TestSqliteProvider(file);
    const v = [[1001001, 1001001]];
    sql.execute("INSERT INTO explore_question (badge_key, section_key, question_key, step_key, kind, tier, sort_order, data) SELECT badge_key, 'a', 'c01', step_key, 'sort', 1, 99, ? FROM explore_step WHERE section_key = 'a' LIMIT 1",
      [JSON.stringify({ verses: v, sort: { bins: ['b1', 'b2'], items: [{ key: '1', in: 'b1', verses: v }, { key: '2', in: 'b2', verses: v }, { key: '3', in: 'zz', verses: v }] } })]);
    sql.execute("INSERT INTO explore_question_text (badge_key, section_key, question_key, lang, body) SELECT badge_key, 'a', 'c01', 'en', ? FROM explore_badge LIMIT 1",
      [JSON.stringify({ ask: 'Who?', bins: { b1: 'One', b2: 'Two' }, cards: { 1: 'first' }, why: '' })]);
    sql.close();
    const repo = repoOf(file), key = repo.getBadges('en')[0]!.def.key;
    const range = { start: 1001001, end: 1001001 };
    expect(sortsOf(repo.getSection(key, 'a', 'en'))[0]).toMatchObject({ key: 'c01', ask: 'Who?', bins: [{ key: 'b1', title: 'One' }, { key: 'b2', title: 'Two' }], items: [{ key: '1', in: 'b1', text: 'first', verses: [range] }, { key: '2', in: 'b2', verses: [range] }] });
  });

  it('reads steps with recipes, sizes, stages and know-step titles into the badge, without any question or list line', () => {
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    expect(repo.hasSteps()).toBe(true);
    const [badge] = repo.getBadges('en');
    const a = badge!.def.sections.find((s) => s.key === 'a')!;
    expect(a.steps!.map((s) => [s.key, s.stage, s.recipe, s.was])).toEqual([
      ['order', 'outline', undefined, undefined], ['lantern-path', 'know', undefined, undefined], ['river-night', 'know', undefined, undefined],
      ['verses', 'verses', undefined, ['keys']], ['check', 'check', undefined, undefined]]);
    expect(a.steps![1]).toMatchObject({ ranges: [{ start: 1001001, end: 1001003 }], fill: [] });
    // A step stored with no ranges covers the whole passage.
    expect(a.steps![0]!.ranges).toEqual([{ start: 1001001, end: 1001006 }]);
    // A short section has one know step with the recipe `whole`.
    const b = badge!.def.sections.find((s) => s.key === 'b')!;
    expect(b.steps!.map((s) => [s.key, s.stage, s.recipe])).toEqual([['harbor-morning', 'know', 'whole'], ['harbor-keys', 'verses', undefined], ['check', 'check', undefined]]);
    expect(a.steps!.every((s) => s.fill.length === 0)).toBe(true);
    expect(a).toMatchObject({ minutes: 25, reviewMinutes: 5, revision: 1, required: true });
    expect(a.activities).toEqual([{ key: 'steps', kind: 'steps', sortOrder: 0 }]);
    expect(badge!.def.levels[0]!.stages!.map((s) => [s.stage, s.minutes, s.mix, s.help, s.needsReviews, s.gapDays])).toEqual([
      [1, 6, 'sections', 'tap', 1, 0], [2, 8, 'mixed', 'more', 2, 2], [3, 10, 'book', 'none', 3, 2]]);
    expect(badge!.def.levels[1]!.stages).toEqual([{ stage: 4, minutes: 8, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }]);
    expect(badge!.strings.steps['a/lantern-path']).toEqual({ title: 'The jars and the bread' });
    expect(badge!.strings.steps['a/order']).toBeUndefined();
    expect(badge!.strings.steps['b/harbor-morning']).toEqual({ title: 'The harbor at dawn' });
    expect(badge!.strings.sections.a!.title).toBe('The lantern keeper');
    // The points are filled from the list (here the whole list); their words are the list lines'.
    expect(a.points.map((p) => p.key)).toEqual(['e01', 'e02', 'e03', 'e04', 'e05', 'e06']);
    expect(badge!.strings.points['a/e04']).toEqual({ title: 'Perrin climbs the hill with a lamp' });
    // Only the speakers of quotes are named in the badge: the rest of the catalog's names come with the catalog.
    expect(badge!.strings.people).toEqual({ mira: 'Mira' });
    expect(JSON.stringify(badge)).not.toContain('"ask"');
    expect(JSON.stringify(badge)).not.toContain('What did Mira fill');
  });

  it('gives one section with steps, list, written words and quotes in the language, then its base language, then none', () => {
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    const en = repo.getSection('kth.fixture', 'a', 'en')!;
    expect(en).toMatchObject({ badge: 'kth.fixture', section: 'a', revision: 1 });
    expect(en.steps.map((s) => [s.key, s.stage, s.recipe])).toEqual([['order', 'outline', undefined], ['lantern-path', 'know', undefined], ['river-night', 'know', undefined], ['verses', 'verses', undefined], ['check', 'check', undefined]]);
    expect(en.list).toMatchObject({ type: 'events' });
    expect(en.list!.items).toHaveLength(6);
    expect(en.list!.items[0]).toEqual({ key: 'e01', sortOrder: 1, verseStart: 1001001, verseEnd: 1001001, unordered: false, text: 'Mira fills the oil jars', group: 'g1' });
    expect(en.list!.groups).toEqual([{ key: 'g1', title: 'The jars and the bread' }, { key: 'g2', title: 'The hill' }, { key: 'g3', title: 'The boat and the lantern' }]);
    expect(en.list!.items.map((i) => i.group)).toEqual(['g1', 'g1', 'g2', 'g2', 'g3', 'g3']);
    expect(en.quotes).toEqual([{ key: 's1001003', section: 'a', verseId: 1001003, speaker: 'mira', texts: {}, whole: true }]);
    expect(en.questions).toHaveLength(4);
    expect(en.questions[3]).toMatchObject({ key: 'm01', kind: 'match', data: { verses: [{ start: 1001001, end: 1001004 }] }, body: { why: 'Each one has a task.', pairs: [['Mira', 'Fills the oil jars'], ['Tomas', 'Carries bread'], ['Perrin', 'Climbs the hill']] } });
    const q1 = en.questions[0]!;
    expect(q1).toMatchObject({ key: 'q001', step: 'lantern-path', kind: 'choice', tier: 1, spare: false, data: { verses: [{ start: 1001001, end: 1001001 }] } });
    expect(q1.body).toMatchObject({ ask: 'What did Mira fill before the night began?', right: 'The oil jars', typed: ['oil jars', 'the oil jars'] });
    expect(repo.getSection('kth.fixture', 'a', 'en-GB')!.questions[0]!.body!.right).toBe('The oil jars');
    expect(repo.getSection('kth.fixture', 'a', 'en-GB')!.list!.items).toHaveLength(6);
    const de = repo.getSection('kth.fixture', 'a', 'de')!;
    expect(de.questions).toHaveLength(4);
    expect(de.questions.every((q) => q.body === undefined)).toBe(true);
    expect(de.steps).toHaveLength(5);
    expect(de.list).toBeUndefined(); // a list that is not translated is not used
    expect(repo.getSection('kth.fixture', 'b', 'en')!.quotes).toEqual([]);
  });

  it('gives the blanks of the official version with their slips, and the topics, for this section only', () => {
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    const a = repo.getSection('kth.fixture', 'a', 'en')!;
    expect(a.blanks).toMatchObject({ bibleUuid: KJV, bible: 'KJV' });
    expect(Object.keys(a.blanks!.verses).map(Number)).toEqual([1001001, 1001002, 1001003, 1001004, 1001005, 1001006]);
    expect(a.blanks!.verses[1001004]).toEqual([{ at: 0, word: 'Perrin', weight: 2 }, { at: 3, word: 'walked', weight: 2 }, { at: 6, word: 'Hill', weight: 3 }]);
    expect(a.blanks!.slips).toEqual({ 1001005: [3, 6, 9, 12, 16] });
    expect(Object.keys(repo.getSection('kth.fixture', 'b', 'en')!.blanks!.verses).map(Number)[0]).toBe(1001007);
    expect(a.topics!.map((t) => [t.key, t.sortOrder, t.text, t.verses, t.also])).toEqual([
      ['t01', 1, 'Mira begins her work', [1001001], []], ['t02', 2, 'An errand for the baker', [1001002], []], ['t03', 3, 'A request for more', [1001003], []],
      ['t04', 4, 'Climbing the hill', [1001004], []], ['t05', 5, 'Tying up for the night', [1001005], []]]);
    expect(a.topics![3]!.why).toEqual({ 1001004: 'Verse 4 of the tale bears on it.' });
    // The language chain reaches the official version of its base language; a language with none has none.
    expect(repo.getSection('kth.fixture', 'a', 'en-GB')!.blanks!.bible).toBe('KJV');
    const de = repo.getSection('kth.fixture', 'a', 'de')!;
    expect(de.blanks).toBeUndefined();
    // Topics without words in the language come without text (the reader leaves them out).
    expect(de.topics).toHaveLength(5);
    expect(de.topics!.every((t) => t.text === undefined && t.why === undefined)).toBe(true);
    expect(repo.getBadges('en')[0]!.def.slips).toEqual({ single: 12, words: 4 });
  });

  it('the first official version of a language is the one used; marks that are not valid are dropped; explain is read', () => {
    const file = join(tmp, 'out', 'two-bibles.db');
    copyFileSync(join(tmp, 'out', 'steps.db'), file);
    const sql = new TestSqliteProvider(file);
    open.push(sql);
    sql.exec(`INSERT INTO explore_blank_bible (badge_key, lang, sort_order, bible_uuid, abbreviation) VALUES ('kth.fixture', 'en', -1, '${BSB}', 'BSB');
      INSERT INTO explore_blank (badge_key, section_key, bible_uuid, verse_id, marks, slips) VALUES
        ('kth.fixture', 'a', '${BSB}', 1001001, '[[0,"Mira",3],[2,"keeper",9],["x","y",1],[4,"",2]]', '[2,"z"]'),
        ('kth.fixture', 'a', '${BSB}', 1001002, '[]', NULL);
      UPDATE explore_badge SET options = '{"slips":{"single":0,"words":4}}';`);
    sql.close();
    open.pop();
    const repo = repoOf(file);
    const a = repo.getSection('kth.fixture', 'a', 'en')!;
    expect(a.blanks).toEqual({ bibleUuid: BSB, bible: 'BSB', verses: { 1001001: [{ at: 0, word: 'Mira', weight: 3 }] }, slips: { 1001001: [2] } });
    expect(repo.getBadges('en')[0]!.def.slips).toBeUndefined(); // not a whole size: the app's default
    const q = repo.getSection('kth.fixture', 'b', 'en')!.questions.find((x) => x.key === 'q002')!;
    expect(q.data.explain).toBe(true);
  });

  it('a list translated in part is no list', () => {
    const sql = new TestSqliteProvider(join(tmp, 'out', 'steps.db'));
    open.push(sql);
    sql.exec("INSERT INTO explore_string (badge_key, lang, scope, item, field, text) VALUES ('kth.fixture', 'fr', 'item', 'a/e01', 'title', 'Mira remplit les jarres')");
    sql.close();
    open.pop();
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    expect(repo.getSection('kth.fixture', 'a', 'fr')!.list).toBeUndefined();
    // and 'fr' with every line translated would be a list
    const sql2 = new TestSqliteProvider(join(tmp, 'out', 'steps.db'));
    open.push(sql2);
    for (const k of ['e02', 'e03', 'e04', 'e05', 'e06']) sql2.execute("INSERT INTO explore_string (badge_key, lang, scope, item, field, text) VALUES ('kth.fixture', 'fr', 'item', ?, 'title', 'ligne')", [`a/${k}`]);
    sql2.close();
    open.pop();
    expect(repoOf(join(tmp, 'out', 'steps.db')).getSection('kth.fixture', 'a', 'fr-CA')!.list!.items).toHaveLength(6);
  });

  it('gives the catalog: entries with forms by Bible module, names, and the quotes', () => {
    const repo = repoOf(join(tmp, 'out', 'steps.db'));
    const c = repo.getCatalog('kth.fixture', 'en')!;
    expect(c.badge).toBe('kth.fixture');
    expect(c.entries.map((e) => e.key)).toEqual(['mira', 'tomas', 'perrin', 'ola', 'lune', 'ashford', 'gull', 'tarn', 'n-7']);
    expect(c.entries[0]).toEqual({ key: 'mira', type: 'person', group: 'Lantern people', verses: [1001001, 1001006, 1001010], name: 'Mira', forms: { [KJV]: ['Mira'], [BSB]: ['Mira'] } });
    expect(c.entries[6]!.forms).toEqual({ [KJV]: ['Gull Hill'], [BSB]: ['Gull Hill'] });
    expect(c.entries[8]).toEqual({ key: 'n-7', type: 'number', group: 'count', value: 7, verses: [1001010], forms: {} });
    expect(c.quotes).toEqual([{ key: 's1001003', section: '', verseId: 1001003, speaker: 'mira', texts: { [KJV]: 'Bring the oil jars here now', [BSB]: 'Bring the jars of oil here at once' } }]);
    // One Bible's forms only.
    const bsb = repo.getCatalog('kth.fixture', 'en', BSB)!;
    expect(bsb.entries[0]!.forms).toEqual({ [BSB]: ['Mira'] });
    expect(bsb.quotes[0]!.texts).toEqual({ [BSB]: 'Bring the jars of oil here at once' });
    // A Bible the catalog has no forms for: entries without forms (the app tries other forms, or skips the gap).
    expect(repo.getCatalog('kth.fixture', 'en', 'unknown-uuid')!.entries[0]!.forms).toEqual({});
    // Names in the language asked, or none.
    expect(repo.getCatalog('kth.fixture', 'en-US')!.entries[0]!.name).toBe('Mira');
    expect(repo.getCatalog('kth.fixture', 'de')!.entries[0]!.name).toBeUndefined();
    expect(repo.getCatalog('kth.other', 'en')).toBeNull();
  });

  it('gives the entry data fields: same, kin, also, quiet', () => {
    const file = join(tmp, 'out', 'data.db');
    const sql = new TestSqliteProvider(file);
    open.push(sql);
    sql.exec(loadSchemaSql(SCHEMA));
    sql.exec(`INSERT INTO explore_badge (badge_key, version, books, art_key) VALUES ('t', 1, '[1]', 'x');
      INSERT INTO explore_entry (badge_key, entry_key, type, group_key, data, verses) VALUES
        ('t', 'abram', 'person', 'g', '{"same":"abraham"}', '[1]'), ('t', 'rain', 'thing', 'g', '{"kin":["flood"],"also":"weather"}', '[2]'), ('t', 'god', 'person', 'g', '{"quiet":true}', '[3]');`);
    sql.close();
    open.pop();
    const c = repoOf(file).getCatalog('t', 'en')!;
    expect(c.entries[0]).toMatchObject({ key: 'abram', same: 'abraham' });
    expect(c.entries[1]).toMatchObject({ key: 'rain', kin: ['flood'], also: 'weather' });
    expect(c.entries[2]).toMatchObject({ key: 'god', quiet: true });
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

describe('a module from before the parts of the outline', () => {
  it('parts whose titles are missing in the language give a list without parts', () => {
    const file = join(tmp, 'out', 'noparts-titles.db');
    copyFileSync(join(tmp, 'out', 'steps.db'), file);
    const sql = new TestSqliteProvider(file);
    open.push(sql);
    sql.exec("DELETE FROM explore_string WHERE scope = 'part' AND item = 'a/g2'");
    sql.close();
    open.pop();
    const list = repoOf(file).getSection('kth.fixture', 'a', 'en')!.list!;
    expect(list.items).toHaveLength(6);
    expect(list.groups).toBeUndefined();
  });

  it('without the columns `was` and `part_key` steps and list read as before', () => {
    const file = join(tmp, 'out', 'v030.db');
    copyFileSync(join(tmp, 'out', 'steps.db'), file);
    const sql = new TestSqliteProvider(file);
    open.push(sql);
    sql.exec('ALTER TABLE explore_step DROP COLUMN was; ALTER TABLE explore_item DROP COLUMN part_key;');
    sql.close();
    open.pop();
    const repo = repoOf(file);
    const a = repo.getBadges('en')[0]!.def.sections.find((s) => s.key === 'a')!;
    expect(a.steps!.map((s) => s.key)).toEqual(['order', 'lantern-path', 'river-night', 'verses', 'check']);
    expect(a.steps!.every((s) => s.was === undefined)).toBe(true);
    const sec = repo.getSection('kth.fixture', 'a', 'en')!;
    expect(sec.list!.items).toHaveLength(6);
    expect(sec.list!.groups).toBeUndefined();
    expect(sec.list!.items.every((i) => i.group === undefined)).toBe(true);
  });
});

describe('a module without steps', () => {
  it('a module of schema 0.2.0 (no blanks, topics or badge options) still opens and plays', () => {
    const file = join(tmp, 'out', 'v020.db');
    copyFileSync(join(tmp, 'out', 'steps.db'), file);
    const sql = new TestSqliteProvider(file);
    open.push(sql);
    sql.exec("DROP TABLE explore_blank; DROP TABLE explore_blank_bible; DROP TABLE explore_topic; ALTER TABLE explore_badge DROP COLUMN options; UPDATE explore_review_stage SET help = 'bank' WHERE stage = 1;");
    sql.close();
    open.pop();
    const repo = repoOf(file);
    const badge = repo.getBadges('en')[0]!;
    expect(badge.def.slips).toBeUndefined();
    expect(badge.def.sections.find((s) => s.key === 'a')!.steps).toHaveLength(5);
    expect(badge.def.levels[0]!.stages![0]!.help).toBe('bank'); // the older name stays in the data: the player reads it as tap
    const a = repo.getSection('kth.fixture', 'a', 'en')!;
    expect(a.blanks).toBeUndefined();
    expect(a.topics).toBeUndefined();
    expect(a.questions).toHaveLength(4);
    expect(a.list!.items).toHaveLength(6);
  });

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
      DROP TABLE explore_item; DROP TABLE explore_entry_form; DROP TABLE explore_entry;
      ALTER TABLE explore_section DROP COLUMN minutes; ALTER TABLE explore_section DROP COLUMN review_minutes; ALTER TABLE explore_section DROP COLUMN revision;
      ALTER TABLE explore_section DROP COLUMN list_type;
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
    expect(repo.getSection('t.old', 's', 'en')!.list).toBeUndefined();
    expect(repo.getCatalog('t.old', 'en')).toEqual({ badge: 't.old', entries: [], quotes: [] });
    expect(repo.getQuotes('t.old')).toHaveLength(1);
  });
});
