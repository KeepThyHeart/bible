// node --test scripts/explore/build-explore.test.mjs
// Synthetic fixtures only: nothing from the real draft content or art is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExploreBuildError, buildExplore, checkContent, readArtDir } from './build-explore.mjs';
import { readContentDir } from './content-folder.mjs';
import { loadMakers } from './make-check.mjs';
import { BIBLES, TEXT, verseText as fixtureVerseText, versesOf as fixtureVersesOf } from './fixtures/synthetic-bible.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const Database = createRequire(join(repoRoot, 'package.json'))('better-sqlite3');
const CLI = join(here, 'build-explore.mjs');
const FAKE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const KJV_UUID = '11111111-2222-4333-8444-555555555555';

const tmp = mkdtempSync(join(tmpdir(), 'explore-test-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));

function makeArtDir(files) {
  const dir = mkdtempSync(join(tmp, 'art-'));
  for (const f of files) writeFileSync(join(dir, f), FAKE_PNG);
  return dir;
}
const FULL_ART = ['alpha-720.local.png', 'alpha-160.local.png', 'beta-720.png', 'beta-160.png', 'star-silver-160.local.png', 'star-gold-160.png'];
const artDirFull = makeArtDir(FULL_ART);
const art = () => readArtDir(artDirFull);

const VERSES = { 1003013: 'And the Lord God said unto the woman, What is this that thou hast done? And the woman said, The serpent beguiled me, and I did eat.' };
const verseText = (abbr, id) => (abbr === 'KJV' ? VERSES[id] : undefined);

function section(key, group, extra = {}) {
  return {
    key, group, required: false, title: { en: `Title ${key}` }, summary: { en: `Summary ${key}` },
    passages: [[1001001, 1001010]], keyVerses: [[1001002, 1001002]],
    points: [1, 2, 3].map((n) => ({ key: `p${n}`, range: [1001000 + n, 1001000 + n], title: { en: `Point ${n}` } })),
    activities: ['order', 'blanks'], ...extra,
  };
}

function makeContent() {
  return {
    badges: [
      {
        key: 't.alpha', version: 1, books: [1], title: { en: 'Alpha' }, difficulty: 'easy', art: 'alpha',
        review: { questions: 10, pass: 8 },
        groups: [{ key: 'g1', title: { en: 'One' } }, { key: 'g2', title: { en: 'Two' } }],
        levels: [
          { level: 1, electives: 2, groupMinimums: { g1: 1, g2: 1 } },
          { level: 2, electives: 3, emblem: { art: 'star-silver', x: 40, y: 82 } },
          { level: 3, electives: 4, emblem: { art: 'star-gold', x: 60, y: 82 } },
        ],
        people: { en: { eve: 'Eve' } },
        sections: [
          section('s0', 'g1', { required: true }),
          section('s1', 'g1', {
            review: { questions: 3, pass: 2 },
            quotes: [{ key: 'q1', verse: 1003013, speaker: 'eve', text: { KJV: 'The serpent beguiled me, and I did eat' } }],
            activities: ['order', 'who_said'],
          }),
          section('s2', 'g1', { review: { questions: 3, pass: 2 } }),
          section('s3', 'g2', { after: [{ section: 's2', locked: false }] }),
          section('s4', 'g2'),
        ],
      },
      {
        key: 't.beta', version: 2, books: [2], art: 'beta', requires: ['t.alpha'],
        groups: [{ key: 'only', title: { en: 'Only' } }],
        levels: [{ level: 1, electives: 0 }],
        sections: [section('b0', 'only', { required: true, passages: [[2001001, 2001010]], keyVerses: [], points: [], activities: ['odd'] })],
      },
    ],
  };
}

const run = (mutate, options = {}) => {
  const c = makeContent();
  mutate?.(c, c.badges[0], c.badges[1]);
  return checkContent(c, { art: art(), verseText, bibleUuids: { KJV: KJV_UUID }, ...options });
};

/** Exactly one error of `code`, naming the badge, (section) and containing the reason text. */
function expectOne(result, code, { badge, section: sec, reason }) {
  assert.equal(result.errors.length, 1, `expected exactly one error, got: ${result.errors.map((e) => e.message).join(' | ')}`);
  const e = result.errors[0];
  assert.equal(e.code, code);
  assert.ok(e.message.includes(`badge "${badge}"`), e.message);
  if (sec) assert.ok(e.message.includes(`section "${sec}"`), e.message);
  assert.ok(e.message.toLowerCase().includes(reason.toLowerCase()), e.message);
}

test('the valid synthetic content has no errors and no warnings', () => {
  const r = run();
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

// --- one test per check ---------------------------------------------------------------------------------------
test('check: every section has a passage range', () => {
  expectOne(run((_c, a) => { a.sections[2].passages = []; }), 'no-passage', { badge: 't.alpha', section: 's2', reason: 'no passage range' });
});
test('check: every section has an activity', () => {
  expectOne(run((_c, a) => { a.sections[2].activities = []; }), 'no-activity', { badge: 't.alpha', section: 's2', reason: 'no activity' });
});
test('check: order needs three or more points', () => {
  expectOne(run((_c, a) => { a.sections[2].points = a.sections[2].points.slice(0, 2); }), 'order-points', { badge: 't.alpha', section: 's2', reason: 'three or more points' });
});
test('check: level numbers run 1, 2, 3', () => {
  expectOne(run((_c, a) => { a.levels[2].level = 4; }), 'level-number', { badge: 't.alpha', reason: 'run 1, 2, 3' });
});
test('check: electives never decrease', () => {
  expectOne(run((_c, a) => { a.levels[1].electives = 1; a.levels[2].electives = 2; a.levels[0].electives = 2; }), 'level-decrease', { badge: 't.alpha', reason: 'fewer than level 1' });
});
test('check: no level asks for more electives than exist', () => {
  expectOne(run((_c, a) => { a.levels[2].electives = 5; }), 'level-too-many', { badge: 't.alpha', reason: 'only 4 elective sections' });
});
test('check: group minimums add up to no more than the level electives', () => {
  expectOne(run((_c, a) => { a.levels[0].groupMinimums = { g1: 2, g2: 1 }; }), 'group-sum', { badge: 't.alpha', reason: 'add up to 3' });
});
test('check: each group has that many electives', () => {
  expectOne(run((_c, a) => { a.levels[2].groupMinimums = { g1: 3 }; }), 'group-too-few', { badge: 't.alpha', reason: 'group "g1" but it has only 2' });
});
test('check: section review minimums fit inside the review', () => {
  const r = run((_c, a) => { a.review = { questions: 4, pass: 3 }; });
  assert.ok(r.errors.length >= 1 && r.errors.every((x) => x.code === 'review-fit'), r.errors.map((x) => x.message).join('|'));
  const e = r.errors[0];
  assert.ok(e.message.includes('badge "t.alpha"') && e.message.includes('section "s1"') && e.message.includes('add up to 6'), e.message);
});
test('check: review questions cover each required section once', () => {
  const r = run((_c, a) => { a.review = { questions: 1, pass: 1 }; a.sections[1].required = true; a.sections[1].review = undefined; a.sections[2].review = undefined; a.levels = [{ level: 1, electives: 1 }]; });
  expectOne(r, 'review-cover', { badge: 't.alpha', reason: 'cannot cover each of the 2 required sections' });
});
test('check: locked "after" rows have no cycle', () => {
  const r = run((_c, a) => {
    a.sections[3].after = [{ section: 's4', locked: true }];
    a.sections[4].after = [{ section: 's3', locked: true }];
  });
  expectOne(r, 'after-cycle', { badge: 't.alpha', reason: 'cycle' });
});
test('check: explore_requires has no cycle', () => {
  const r = run((_c, a) => { a.requires = ['t.beta']; });
  expectOne(r, 'requires-cycle', { badge: 't.alpha', reason: 'cycle' });
});
test('check: a locked section never waits on one that makes a level unreachable', () => {
  const r = run((_c, a) => { a.sections[0].after = [{ section: 's1', locked: true }, { section: 's2', locked: true }, { section: 's3', locked: true }]; });
  const e = r.errors.find((x) => x.code === 'locked-unreachable');
  assert.ok(e, r.errors.map((x) => x.message).join('|'));
  assert.ok(e.message.includes('badge "t.alpha"') && e.message.includes('section "s0"') && e.message.includes('level 1 is unreachable'), e.message);
});
test('check: a quote must be word for word in its verse', () => {
  const r = run((_c, a) => { a.sections[1].quotes[0].text.KJV = 'The serpent tricked me'; });
  expectOne(r, 'quote-not-in-verse', { badge: 't.alpha', section: 's1', reason: 'not word for word' });
});
test('check: a quote must not name its speaker', () => {
  const r = run((_c, a) => { a.sections[1].quotes[0].text.KJV = 'the woman said, The serpent beguiled me'; a.people.en.eve = 'woman'; });
  expectOne(r, 'quote-names-speaker', { badge: 't.alpha', section: 's1', reason: 'names its speaker "woman"' });
});
test('check: quote text is only skipped (with a warning) when no Bible text is available', () => {
  const r = run((_c, a) => { a.sections[1].quotes[0].text.KJV = 'not in the verse at all'; }, { verseText: undefined });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.code === 'quote-check-skipped'));
});
test('check: a quote needs a module_uuid for its Bible', () => {
  const r = run(undefined, { bibleUuids: {} });
  expectOne(r, 'bible-uuid', { badge: 't.alpha', section: 's1', reason: 'no module_uuid for Bible "KJV"' });
});
test('check: every section keeps a playable activity without who_said', () => {
  expectOne(run((_c, a) => { a.sections[1].activities = ['who_said']; }), 'no-playable-fallback', { badge: 't.alpha', section: 's1', reason: 'unplayable when who_said is unavailable' });
});
test('check: a section names an existing group', () => {
  expectOne(run((_c, a) => { a.sections[2].group = 'nope'; }), 'group-unknown', { badge: 't.alpha', section: 's2', reason: 'group "nope" does not exist' });
});
test('check: group minimums name an existing group', () => {
  expectOne(run((_c, a) => { a.levels[0].groupMinimums = { g1: 1, nope: 1 }; }), 'group-unknown', { badge: 't.alpha', reason: 'unknown group "nope"' });
});
test('check: a badge picture needs both sizes', () => {
  const r = run(undefined, { art: readArtDir(makeArtDir(FULL_ART.filter((f) => f !== 'alpha-160.local.png'))) });
  expectOne(r, 'art-size', { badge: 't.alpha', reason: 'no 160px picture' });
});
test('check: a badge picture must exist', () => {
  const r = run((_c, a) => { a.art = 'missing'; });
  assert.equal(r.errors.length, 2);
  assert.ok(r.errors.every((e) => e.code === 'art-size' && e.message.includes('badge "t.alpha"') && e.message.includes('art "missing"')));
});
test('check: an emblem needs the 160 size', () => {
  const r = run(undefined, { art: readArtDir(makeArtDir(FULL_ART.filter((f) => f !== 'star-gold-160.png'))) });
  expectOne(r, 'art-size', { badge: 't.alpha', reason: 'emblem art "star-gold" has no 160px' });
});
test('check: ranges stay inside one book', () => {
  expectOne(run((_c, a) => { a.sections[2].passages = [[1050001, 2001005]]; }), 'range-book', { badge: 't.alpha', section: 's2', reason: 'crosses into another book' });
});
test('check: a range ends at or after its start', () => {
  expectOne(run((_c, a) => { a.sections[2].keyVerses = [[1001009, 1001002]]; }), 'range-order', { badge: 't.alpha', section: 's2', reason: 'ends before it starts' });
});
test('check: keys are non-empty', () => {
  expectOne(run((_c, a) => { a.sections[2].points[0].key = ''; }), 'key-empty', { badge: 't.alpha', section: 's2', reason: 'point key is empty' });
});
test('check: keys are unique', () => {
  expectOne(run((_c, a) => { a.sections[4].key = 's3'; }), 'key-duplicate', { badge: 't.alpha', section: 's3', reason: 'duplicate section key' });
});
test('check: kinds are strings', () => {
  const r = run((_c, a) => { a.sections[2].activities = ['order', 7]; });
  expectOne(r, 'kind-invalid', { badge: 't.alpha', section: 's2', reason: 'must be a non-empty string' });
});
test('warning: a person with no quote is reported but does not fail', () => {
  const r = run((_c, a) => { a.people.en.cain = 'Cain'; });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.code === 'person-unused' && w.message.includes('badge "t.alpha"')));
});

// --- art reading ----------------------------------------------------------------------------------------------
test('art files: .local is stripped, webp accepted, keys may contain hyphens', () => {
  const a = readArtDir(makeArtDir(['star-silver-160.local.png', 'x-720.webp', 'notes.txt']));
  assert.deepEqual([...a.keys()].sort(), ['star-silver|160', 'x|720']);
  assert.equal(a.get('x|720').mime, 'image/webp');
  assert.equal(a.get('star-silver|160').mime, 'image/png');
});

// --- the build ------------------------------------------------------------------------------------------------
test('happy path: builds, no partial files left, and the repository loads the result', () => {
  const out = join(tmp, 'happy', 'explore_core.db');
  const res = buildExplore({ content: makeContent(), artDir: artDirFull, out, bibleUuids: { KJV: KJV_UUID }, verseText, uuid: '99999999-0000-4000-8000-000000000000', abbreviation: 'EXP' });
  assert.deepEqual(readdirSync(dirname(out)), ['explore_core.db']);
  assert.equal(res.counts.explore_badge, 2);
  assert.equal(res.counts.explore_section, 6);
  assert.equal(res.counts.explore_art, 6);
  assert.equal(res.counts.explore_quote_text, 1);

  const db = new Database(out, { readonly: true });
  const info = db.prepare('SELECT module_uuid, module_type, abbreviation, format FROM module_info').get();
  assert.deepEqual({ ...info }, { module_uuid: '99999999-0000-4000-8000-000000000000', module_type: 'explore', abbreviation: 'EXP', format: 'explore-module' });
  assert.equal(db.prepare("SELECT bible_uuid FROM explore_quote_text").pluck().get(), KJV_UUID);
  assert.deepEqual(db.prepare("SELECT activity_key FROM explore_activity WHERE section_key='s1' ORDER BY sort_order").pluck().all(), ['order', 'who_said']);
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope='point' AND item='s1/p1'").pluck().get(), 'Point 1');
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope='person' AND item='eve'").pluck().get(), 'Eve');
  assert.deepEqual({ ...db.prepare('SELECT emblem_art_key, emblem_x, emblem_y FROM explore_level WHERE level = 2 AND badge_key = ?').get('t.alpha') }, { emblem_art_key: 'star-silver', emblem_x: 40, emblem_y: 82 });
  assert.equal(db.prepare("SELECT count(*) FROM explore_level_group").pluck().get(), 2);
  assert.equal(db.prepare("SELECT count(*) FROM explore_after WHERE locked = 0").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM explore_requires").pluck().get(), 1);
  db.close();
});

test('a second activity of the same kind is keyed kind-2', () => {
  const out = join(tmp, 'dup', 'e.db');
  const c = makeContent();
  c.badges[0].sections[2].activities = ['order', 'blanks', 'blanks'];
  buildExplore({ content: c, artDir: artDirFull, out, bibleUuids: { KJV: KJV_UUID }, verseText });
  const db = new Database(out, { readonly: true });
  assert.deepEqual(db.prepare("SELECT activity_key FROM explore_activity WHERE section_key='s2' ORDER BY sort_order").pluck().all(), ['order', 'blanks', 'blanks-2']);
  db.close();
});

test('a failing build throws ExploreBuildError and writes nothing', () => {
  const out = join(tmp, 'fail', 'e.db');
  const c = makeContent();
  c.badges[0].sections[2].passages = [];
  assert.throws(() => buildExplore({ content: c, artDir: artDirFull, out, bibleUuids: { KJV: KJV_UUID }, verseText }), (e) => e instanceof ExploreBuildError && /section "s2"/.test(e.message));
  assert.equal(existsSync(out), false);
});

test('the ExploreRepository reads the built db (via node type transforms)', () => {
  const out = join(tmp, 'repo', 'e.db');
  buildExplore({ content: makeContent(), artDir: artDirFull, out, bibleUuids: { KJV: KJV_UUID }, verseText });
  const script = `
    import { createRequire } from 'node:module';
    const Database = createRequire(${JSON.stringify(join(repoRoot, 'package.json'))})('better-sqlite3');
    const { ExploreRepository } = await import(${JSON.stringify(join(repoRoot, 'packages/core/src/Data/Repositories/ExploreRepository.ts'))});
    const db = new Database(${JSON.stringify(out)}, { readonly: true });
    const sql = { queryOne: (s, p) => db.prepare(s).get(...(p ?? [])), queryAll: (s, p) => db.prepare(s).all(...(p ?? [])) };
    const repo = new ExploreRepository(sql);
    const badges = repo.getBadges('en');
    const a = badges.find((b) => b.def.key === 't.alpha');
    console.log(JSON.stringify({ n: badges.length, sections: a.def.sections.length, levels: a.def.levels.length, emblems: a.emblems.length,
      title: a.strings.badge.title, requires: badges.find((b) => b.def.key === 't.beta').requires, art: repo.getArtSizes('alpha'), quotes: a.def.sections.length }));
  `;
  const r = spawnSync(process.execPath, ['--experimental-transform-types', '--no-warnings', '--input-type=module', '-e', script], { encoding: 'utf8' });
  if (r.status !== 0 && /ERR_UNSUPPORTED|Unknown file extension|Cannot find/.test(r.stderr)) {
    console.warn('skipping repository load: node cannot import the TypeScript here\n' + r.stderr.slice(0, 300));
    return;
  }
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(got.n, 2);
  assert.equal(got.sections, 5);
  assert.equal(got.levels, 3);
  assert.equal(got.emblems, 2);
  assert.equal(got.title, 'Alpha');
  assert.deepEqual(got.requires, ['t.alpha']);
});

// --- the CLI --------------------------------------------------------------------------------------------------
test('CLI: builds with --bible-uuid, exits 0', () => {
  const contentPath = join(tmp, 'content.json');
  const c = makeContent();
  c.badges[0].sections[1].quotes = []; // no Bible text in the CLI test: keep it quote-free
  writeFileSync(contentPath, JSON.stringify(c));
  const out = join(tmp, 'cli-ok', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', contentPath, '--art', artDirFull, '--out', out, '--bible-uuid', `KJV=${KJV_UUID}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(out));
});

test('CLI: a failing check exits non-zero, names badge, section and reason, and leaves no file behind', () => {
  const contentPath = join(tmp, 'bad.json');
  const c = makeContent();
  c.badges[0].sections[1].quotes = [];
  c.badges[0].sections[2].activities = [];
  writeFileSync(contentPath, JSON.stringify(c));
  const out = join(tmp, 'cli-bad', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', contentPath, '--art', artDirFull, '--out', out], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /badge "t.alpha", section "s2": section has no activity/);
  assert.equal(existsSync(out), false);
  assert.deepEqual(existsSync(dirname(out)) ? readdirSync(dirname(out)) : [], []);
});

test('CLI: quotes with no Bible text available warn and still build when a uuid is given', () => {
  const contentPath = join(tmp, 'quote.json');
  writeFileSync(contentPath, JSON.stringify(makeContent()));
  const out = join(tmp, 'cli-warn', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', contentPath, '--art', artDirFull, '--out', out, '--bible-uuid', `KJV=${KJV_UUID}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /quote word-for-word check skipped/);
});

// =================================================================================================================
// The stepped format: a folder with badges.json, sections/ and catalogs/
// =================================================================================================================
const SYNTHETIC = join(here, 'fixtures', 'synthetic');
const fixtureArt = makeArtDir(['fixture-720.png', 'fixture-160.png', 'star-silver-160.png']);
const BSB_UUID = '66666666-7777-4888-8999-000000000000';
const UUIDS = { KJV: KJV_UUID, BSB: BSB_UUID };
const TEXTED = { versesOf: fixtureVersesOf, verseText: fixtureVerseText, bibles: BIBLES, bibleUuids: UUIDS };

/** Stand-in makers: every step makes `perStep` questions, as `makeSection` of make-check.mjs's contract does. */
const stubMakers = (perStep = 10, mutate) => ({
  available: true, source: 'stub',
  makeSection: (ctx) => {
    const steps = ctx.section.steps.map((step) => ({ step, seconds: 100, questions: [{ maker: 'topic', source: 'catalog', verses: [1001001], choices: ['a', 'b', 'c', 'd'], count: perStep }] }));
    mutate?.(steps, ctx);
    return { steps };
  },
});

/** Mutations of the stand-in makers apply to one section, one version and one seed, so one error comes out. */
const only = (ctx) => ctx.section.section === 'a' && ctx.bible.abbr === 'KJV' && ctx.seed === 1;

/** The synthetic folder in memory: { badges, sections: [{ file, data }], catalogs: [{ file, data }] }, deep-copied so a test may change it. */
function loadFolder() {
  const f = readContentDir(SYNTHETIC);
  return JSON.parse(JSON.stringify({ badges: f.badges, sections: f.sections, catalogs: f.catalogs, blanks: f.blanks }));
}
const sec = (folder, key) => folder.sections.find((x) => x.data.section === key).data;
const cat = (folder) => folder.catalogs[0].data;
const blanksOf = (folder, key) => folder.blanks.find((x) => x.file === `fixture.${key}.txt`);
let outN = 0;
const folderOut = () => join(tmp, `folder-${++outN}`, 'e.db');

function buildFolder(mutate, options = {}) {
  const folder = loadFolder();
  mutate?.(folder, folder.badges.badges[0]);
  const out = folderOut();
  try {
    const res = buildExplore({ folder, artDir: fixtureArt, out, ...TEXTED, ...options });
    return { res, out, errors: [] };
  } catch (e) {
    assert.ok(e instanceof ExploreBuildError, e.stack);
    assert.equal(existsSync(out), false, 'a failed build writes nothing');
    return { errors: e.errors, out };
  }
}

/** Exactly one error of `code`, naming the badge, (section) and containing the reason text. */
function failsWith(r, code, { section: sk, reason }) {
  assert.equal(r.errors.length, 1, `expected exactly one error, got: ${r.errors.map((e) => e.message).join(' | ')}`);
  const e = r.errors[0];
  assert.equal(e.code, code);
  assert.ok(e.message.includes('badge "kth.fixture"'), e.message);
  if (sk) assert.ok(e.message.includes(`section "${sk}"`), e.message);
  assert.ok(e.message.toLowerCase().includes(reason.toLowerCase()), e.message);
}

test('folder: the synthetic content builds with no errors and no warnings', () => {
  const { res, errors } = buildFolder();
  assert.deepEqual(errors, []);
  assert.deepEqual(res.warnings, []);
  assert.match(res.notes.join('\n'), /was not run, and stage pools were not counted \(skipped: no makers given\)/);
});

test('folder: without Bible text the rules that need it are skipped, with a note', () => {
  const { res, errors } = buildFolder(null, { versesOf: undefined, verseText: undefined, bibles: undefined });
  assert.deepEqual(errors, []);
  assert.match(res.notes.join('\n'), /No Bible text given/);
});

test('folder: the committed synthetic content is what the generator writes', () => {
  const dir = join(tmp, 'regen');
  const r = spawnSync(process.execPath, [join(here, 'fixtures', 'make-synthetic.mjs'), dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['badges.json', 'sections/fixture.a.json', 'sections/fixture.b.json', 'catalogs/fixture.json', 'blanks/fixture.a.txt', 'blanks/fixture.b.txt'])
    assert.equal(readFileSync(join(dir, f), 'utf8'), readFileSync(join(SYNTHETIC, f), 'utf8'), `${f} is out of date: run make-synthetic.mjs`);
});

test('folder: writes steps, recipes, list, catalog, words, stages, sizes and one steps activity per section', () => {
  const { res, out } = buildFolder();
  const db = new Database(out, { readonly: true });
  assert.equal(res.counts.explore_step, 8);
  assert.equal(res.counts.explore_item, 12);
  assert.equal(res.counts.explore_entry, 9);
  assert.equal(res.counts.explore_entry_form, 16);
  assert.equal(res.counts.explore_question, 7);
  assert.equal(res.counts.explore_question_text, 7);
  assert.equal(res.counts.explore_topic, 10);
  assert.equal(res.counts.explore_blank, 12);
  assert.equal(res.counts.explore_blank_bible, 1);
  assert.equal(res.counts.explore_review_stage, 4);
  assert.deepEqual(db.prepare("SELECT step_key, stage, ranges, recipe FROM explore_step WHERE section_key = 'a' ORDER BY sort_order").all().map((r) => [r.step_key, r.stage, r.ranges, r.recipe]), [
    ['order', 'outline', null, null],
    ['lantern-path', 'know', '[[1001001,1001003]]', null],
    ['river-night', 'know', '[[1001004,1001006]]', null],
    ['verses', 'verses', null, null],
    ['check', 'check', null, null],
  ]);
  assert.equal(db.prepare("SELECT recipe FROM explore_step WHERE section_key = 'b' AND step_key = 'harbor-morning'").pluck().get(), 'whole');
  // A step that took the place of older ones lists their keys.
  assert.equal(db.prepare("SELECT was FROM explore_step WHERE section_key = 'a' AND step_key = 'verses'").pluck().get(), '["keys"]');
  assert.equal(db.prepare("SELECT count(*) FROM explore_step WHERE section_key = 'a' AND was IS NOT NULL").pluck().get(), 1);
  assert.equal(db.prepare("SELECT count(*) FROM pragma_table_info('explore_step') WHERE name = 'fill'").pluck().get(), 0);
  assert.deepEqual({ ...db.prepare("SELECT kind, tier, spare, data FROM explore_question WHERE question_key = 'q002' AND section_key = 'a'").get() }, { kind: 'choice', tier: 2, spare: 0, data: '{"verses":[[1001004,1001004]]}' });
  const body = JSON.parse(db.prepare("SELECT body FROM explore_question_text WHERE section_key = 'a' AND question_key = 'q001' AND lang = 'en'").pluck().get());
  assert.deepEqual(Object.keys(body), ['ask', 'right', 'wrong', 'typed', 'why']);
  // Minutes come from badges.json; the list and its type from the section.
  assert.deepEqual({ ...db.prepare("SELECT minutes, review_minutes, revision, list_type FROM explore_section WHERE section_key = 'a'").get() }, { minutes: 25, review_minutes: 5, revision: 1, list_type: 'events' });
  assert.deepEqual(db.prepare("SELECT item_key, sort_order, verse_start, verse_end, unordered FROM explore_item WHERE section_key = 'a' ORDER BY sort_order").all().map((r) => `${r.item_key}:${r.sort_order}:${r.verse_start}-${r.verse_end}:${r.unordered}`),
    ['e01:1:1001001-1001001:0', 'e02:2:1001002-1001002:0', 'e03:3:1001003-1001003:0', 'e04:4:1001004-1001004:0', 'e05:5:1001005-1001005:0', 'e06:6:1001006-1001006:0']);
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'item' AND item = 'a/e04' AND lang = 'en'").pluck().get(), 'Perrin climbs the hill with a lamp');
  // Points are filled from the list: the whole list when it is six lines or fewer.
  assert.deepEqual(db.prepare("SELECT point_key FROM explore_point WHERE section_key = 'a' ORDER BY sort_order").pluck().all(), ['e01', 'e02', 'e03', 'e04', 'e05', 'e06']);
  // Know steps carry titles; later steps carry none.
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'step' AND item = 'a/lantern-path' AND lang = 'en' AND field = 'title'").pluck().get(), 'The jars and the bread');
  assert.equal(db.prepare("SELECT count(*) FROM explore_string WHERE scope = 'step' AND item = 'a/order'").pluck().get(), 0);
  // The catalog: entries, numbers, forms by Bible module, names, and the quotes of the badge (section_key '').
  assert.deepEqual({ ...db.prepare("SELECT type, group_key, data, verses FROM explore_entry WHERE entry_key = 'mira'").get() }, { type: 'person', group_key: 'Lantern people', data: '{}', verses: '[1001001,1001006,1001010]' });
  assert.deepEqual({ ...db.prepare("SELECT type, group_key, data FROM explore_entry WHERE entry_key = 'n-7'").get() }, { type: 'number', group_key: 'count', data: '{"value":7}' });
  assert.equal(db.prepare("SELECT forms FROM explore_entry_form WHERE entry_key = 'gull' AND bible_uuid = ?").pluck().get(BSB_UUID), '["Gull Hill"]');
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'person' AND item = 'ashford'").pluck().get(), 'Ashford');
  assert.deepEqual(db.prepare('SELECT section_key, quote_key, whole FROM explore_quote ORDER BY section_key').all().map((r) => `${JSON.stringify(r.section_key)}:${r.quote_key}:${r.whole}`), ['"":s1001003:0', '"a":s1001003:1']);
  assert.equal(db.prepare("SELECT text FROM explore_quote_text WHERE section_key = '' AND bible_uuid = ?").pluck().get(BSB_UUID), 'Bring the jars of oil here at once');
  assert.deepEqual(db.prepare('SELECT level, stage, minutes, mix, help, needs_reviews, gap_days FROM explore_review_stage ORDER BY level, stage').all().map((r) => Object.values(r).join(',')),
    ['1,1,6,sections,tap,1,0', '1,2,8,mixed,more,2,2', '1,3,10,book,none,3,2', '2,4,8,star,none,3,0']);
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'section' AND item = 'b' AND field = 'title'").pluck().get(), 'The harbor at dawn');
  // An older app reads one activity of an unknown kind per section, and so shows "Needs a newer version of the app".
  assert.deepEqual(db.prepare('SELECT section_key, activity_key, kind FROM explore_activity ORDER BY section_key').all().map((r) => `${r.section_key}:${r.activity_key}:${r.kind}`), ['a:steps:steps', 'b:steps:steps']);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  db.close();
});

test('folder: a long list gives an even choice of six points, the first and last included, none unordered', () => {
  const { out, errors } = buildFolder((f) => {
    const a = sec(f, 'a');
    a.passages = [[1001001, 1001012]]; f.badges.badges[0].sections[0].passages = [[1001001, 1001012]];
    a.steps[2].range = [[1001004, 1001012]];
    a.list.items = Array.from({ length: 12 }, (_, i) => ({ key: `e${String(i + 1).padStart(2, '0')}`, text: `Line ${i + 1} of the invented tale`, verses: [1001001 + i, 1001001 + i], ...(i === 5 ? { unordered: true } : {}) }));
    a.list.groups = [0, 1, 2, 3].map((g) => ({ key: `g${g + 1}`, title: ['Jars and oil', 'Bread and bridge', 'Hill and lamp', 'Boat and harbor'][g], items: [0, 1, 2].map((k) => `e${String(g * 3 + k + 1).padStart(2, '0')}`) }));
    a.keyVerses = [[1001001, 1001001], [1001003, 1001003], [1001012, 1001012]];
    a.questions = a.questions.filter((q) => q.step !== 'check' && q.step !== 'river-night').concat([]);
    a.quotes = []; a.people = {};
  }, { versesOf: undefined, verseText: undefined, bibles: undefined });
  assert.deepEqual(errors.map((e) => e.message), []);
  const db = new Database(out, { readonly: true });
  assert.deepEqual(db.prepare("SELECT point_key FROM explore_point WHERE section_key = 'a' ORDER BY sort_order").pluck().all(), ['e01', 'e03', 'e05', 'e08', 'e10', 'e12']);
  assert.equal(db.prepare("SELECT unordered FROM explore_item WHERE item_key = 'e06'").pluck().get(), 1);
  db.close();
});

test('folder: the make check runs every section in each version with two seeds, through the makers given', () => {
  const calls = [];
  const makers = stubMakers(10, (_steps, ctx) => calls.push(`${ctx.section.section}/${ctx.bible.abbr}/${ctx.seed}`));
  const { errors, res } = buildFolder(null, { makers });
  assert.deepEqual(errors, []);
  assert.deepEqual(calls.sort(), ['a/BSB/1', 'a/BSB/2', 'a/KJV/1', 'a/KJV/2', 'b/BSB/1', 'b/BSB/2', 'b/KJV/1', 'b/KJV/2']);
  assert.doesNotMatch(res.notes.join('\n'), /was not run/);
});

test('check: a step that yields under four questions refuses the module', () => {
  failsWith(buildFolder(null, { makers: stubMakers(10, (steps, ctx) => { if (only(ctx)) steps[1].questions[0].count = 3; }) }), 'section-made', { section: 'a', reason: 'only 3 questions can be made' });
});
test('check: a made question with fewer than four different choices refuses the module', () => {
  failsWith(buildFolder(null, { makers: stubMakers(10, (steps, ctx) => { if (only(ctx)) steps[0].questions[0].choices = ['x', 'X', 'y', 'z']; }) }), 'section-made', { reason: 'two choices are the same' });
  failsWith(buildFolder(null, { makers: stubMakers(10, (steps, ctx) => { if (only(ctx)) steps[0].questions[0].choices = ['x', 'y', 'z']; }) }), 'section-made', { reason: 'has 3 choices' });
});
test('check: a thin step (4 or 5 questions) only warns', () => {
  const { errors, res } = buildFolder(null, { makers: stubMakers(10, (steps) => { steps[1].questions[0].count = 5; }) });
  assert.deepEqual(errors, []);
  assert.ok(res.warnings.some((w) => w.code === 'section-made-warning' && /only 5 questions/.test(w.message)));
});
test('check: makers that are not built skip the rule with the reason, and the build still passes', async () => {
  const none = await loadMakers({ path: join(tmp, 'no-such-makers.mjs') });
  assert.equal(none.available, false);
  assert.match(none.reason, /^skipped: no makers at /);
  const { errors, res } = buildFolder(null, { makers: none });
  assert.deepEqual(errors, []);
  assert.match(res.notes.join('\n'), /skipped: no makers at/);
});
test('check: makers load from a module that exports makeSection', async () => {
  const file = join(tmp, 'stub-makers.mjs');
  writeFileSync(file, `export const makeSection = (ctx) => ({ steps: ctx.section.steps.map((step) => ({ step, seconds: 60, questions: [{ maker: 'blanks', source: 'text', verses: [1001001], count: 8 }] })) });\n`);
  const m = await loadMakers({ path: file });
  assert.equal(m.available, true);
  const { errors } = buildFolder(null, { makers: m });
  assert.deepEqual(errors, []);
  const bad = join(tmp, 'bad-makers.mjs');
  writeFileSync(bad, 'export const other = 1;\n');
  assert.equal((await loadMakers({ path: bad })).available, false);
});

// --- round 5: blanks, slips, topics, match, explain, help ------------------------------------------------------
test('folder: writes the official version, blanks with slips, topics with their words, a match question and the explain flag', () => {
  const { out } = buildFolder();
  const db = new Database(out, { readonly: true });
  assert.deepEqual(db.prepare('SELECT badge_key, lang, sort_order, bible_uuid, abbreviation FROM explore_blank_bible').all().map((r) => Object.values(r)), [['kth.fixture', 'en', 0, KJV_UUID, 'KJV']]);
  assert.deepEqual({ ...db.prepare("SELECT marks, slips, bible_uuid FROM explore_blank WHERE section_key = 'a' AND verse_id = 1001004").get() }, { marks: '[[0,"Perrin",2],[3,"walked",2,"c"],[6,"Hill",3]]', slips: null, bible_uuid: KJV_UUID });
  assert.equal(db.prepare("SELECT slips FROM explore_blank WHERE section_key = 'a' AND verse_id = 1001005").pluck().get(), '[3,6,9,12,16]');
  assert.equal(db.prepare("SELECT slips FROM explore_blank WHERE section_key = 'b' AND verse_id = 1001009").pluck().get(), '[4,7,10,12,15,19]');
  assert.deepEqual(db.prepare("SELECT topic_key, sort_order, verses, also FROM explore_topic WHERE section_key = 'a' ORDER BY sort_order").all().map((r) => Object.values(r).join(' ')),
    ['t01 1 [1001001] []', 't02 2 [1001002] []', 't03 3 [1001003] []', 't04 4 [1001004] []', 't05 5 [1001005] []']);
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'topic' AND item = 'a/t04' AND field = 'title' AND lang = 'en'").pluck().get(), 'Climbing the hill');
  assert.deepEqual(db.prepare("SELECT item, text FROM explore_string WHERE scope = 'topic' AND field = 'why' AND item LIKE 'a/t04/%'").all().map((r) => ({ ...r })), [{ item: 'a/t04/1001004', text: 'Verse 4 of the tale bears on it.' }]);
  assert.equal(db.prepare("SELECT options FROM explore_badge WHERE badge_key = 'kth.fixture'").pluck().get(), '{"slips":{"single":12,"words":4}}');
  const m = db.prepare("SELECT kind, data FROM explore_question WHERE question_key = 'm01' AND section_key = 'a'").get();
  assert.deepEqual({ ...m }, { kind: 'match', data: '{"verses":[[1001001,1001004]]}' });
  assert.deepEqual(JSON.parse(db.prepare("SELECT body FROM explore_question_text WHERE question_key = 'm01' AND section_key = 'a'").pluck().get()), { pairs: [['Mira', 'Fills the oil jars'], ['Tomas', 'Carries bread'], ['Perrin', 'Climbs the hill']], why: 'Each one has a task.' });
  assert.equal(db.prepare("SELECT data FROM explore_question WHERE question_key = 'q002' AND section_key = 'b'").pluck().get(), '{"verses":[[1001011,1001011]],"explain":true}');
  assert.equal(db.prepare("SELECT version_number FROM schema_version").pluck().get(), '0.4.0');
  db.close();
});

test('folder: a classification is a row of kind "sort" after the written questions, its words apart', () => {
  const sorts = [{ key: 'c01', step: 'check', ask: 'Who does this?', bins: [
    { key: 'b1', title: 'Mira', items: [{ key: '1', text: 'Trims a wick', verses: [[1001001, 1001001]] }, { key: '2', text: 'Counts the jars', verses: [[1001001, 1001001]] }, { key: '3', verses: [[1001002, 1001002]] }] },
    { key: 'b2', title: 'Perrin', items: [{ key: '4', text: 'Goes up alone', verses: [[1001004, 1001004]] }, { key: '5', text: 'Looks far off', verses: [[1001004, 1001004]] }] }] }];
  const { out, errors } = buildFolder((f) => { const d = sec(f, 'a'); sorts[0].step = d.steps.at(-1).key; d.sorts = sorts; });
  assert.deepEqual(errors, []);
  const db = new Database(out, { readonly: true });
  const row = db.prepare("SELECT kind, data FROM explore_question WHERE section_key = 'a' ORDER BY sort_order DESC LIMIT 1").get();
  assert.equal(row.kind, 'sort');
  assert.deepEqual(JSON.parse(row.data).sort, { bins: ['b1', 'b2'], items: [1, 2, 3, 4, 5].map((k) => ({ key: String(k), in: k < 4 ? 'b1' : 'b2', verses: k < 3 ? [[1001001, 1001001]] : k === 3 ? [[1001002, 1001002]] : [[1001004, 1001004]] })) });
  const body = JSON.parse(db.prepare("SELECT body FROM explore_question_text WHERE question_key = 'c01'").pluck().get());
  assert.deepEqual(body, { ask: 'Who does this?', bins: { b1: 'Mira', b2: 'Perrin' }, cards: { 1: 'Trims a wick', 2: 'Counts the jars', 4: 'Goes up alone', 5: 'Looks far off' }, why: '' });
  db.close();
});

test('folder: without a blanks file the section still builds, with a warning and no blank rows', () => {
  const { res, out, errors } = buildFolder((f) => { f.blanks = f.blanks.filter((x) => x.file !== 'fixture.b.txt'); });
  assert.deepEqual(errors, []);
  assert.ok(res.warnings.some((w) => w.section === 'b' && /has no blanks file/.test(w.message)));
  const db = new Database(out, { readonly: true });
  assert.equal(db.prepare("SELECT count(*) FROM explore_blank WHERE section_key = 'b'").pluck().get(), 0);
  assert.equal(db.prepare('SELECT count(*) FROM explore_blank_bible').pluck().get(), 1);
  db.close();
});

test('folder: a language needs an official version for its blanks, which needs a module uuid', () => {
  assert.ok(buildFolder((_f, b) => { b.blankBibles = { en: '' }; }).errors.some((e) => e.code === 'blank-bible' && /blankBibles "en" must name a Bible version/.test(e.message)));
  const noBible = buildFolder((f) => { sec(f, 'a').lang = 'xx'; f.badges.blankBibles = { en: 'KJV' }; }, { versesOf: undefined, verseText: undefined, bibles: undefined });
  assert.ok(noBible.errors.some((e) => e.code === 'blanks-no-bible' && e.section === 'a' && /has no official Bible version/.test(e.message)));
  const noUuid = buildFolder(null, { bibleUuids: { BSB: BSB_UUID } });
  assert.ok(noUuid.errors.some((e) => e.code === 'bible-uuid' && /blanks: no module_uuid for Bible "KJV"/.test(e.message)));
});

test('check: blanks must be the KJV word for word; a blanks file must belong to a listed section', () => {
  failsWith(buildFolder((f) => { blanksOf(f, 'a').text = blanksOf(f, 'a').text.replace('[Mira] the keeper', '[Mira] a keeper'); }), 'section-file', { section: 'a', reason: 'blanks 1:1: text is not the KJV word for word' });
  const stray = buildFolder((f) => { f.blanks.push({ file: 'fixture.zz.txt', text: '' }); });
  assert.deepEqual(stray.errors.map((e) => e.code), ['blanks-file-unlisted']);
  assert.match(stray.errors[0].message, /blanks\/fixture\.zz\.txt is not for a section/);
});

test('folder: every verse of the passage that is not named as a wrong choice is kept out of the choices', () => {
  const { out } = buildFolder((f) => { Object.assign(sec(f, 'a').topics[0], { also: [], wrong: [1001003, 1001004, 1001005, 1001006] }); });
  const db = new Database(out, { readonly: true });
  assert.equal(db.prepare("SELECT also FROM explore_topic WHERE section_key = 'a' AND topic_key = 't01'").pluck().get(), '[1001002]');
  db.close();
});

test('check: topics and slips of the files are checked with the section', () => {
  failsWith(buildFolder((f) => { Object.assign(sec(f, 'a').topics[0], { verses: [1001009], why: { 1001009: 'It bears on it.' } }); }), 'section-file', { section: 'a', reason: 'topic t01: 1:9 in "verses" lies outside the passage' });
  failsWith(buildFolder((f) => { sec(f, 'a').slips[1001005] = 'Ola the sailor | tied the boat | at Tarn Harbor | and waited there | while the tide rose | under the bridge light'; }), 'section-file', { section: 'a', reason: 'slips 1:5: is not the KJV word for word' });
});

test('check: stage help is tap, more or none; the older bank and letters are written as tap and more', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[0].help = 'hints'; }), 'stage-help', { reason: 'is not one of tap, more, none' });
  const { res, out, errors } = buildFolder((_f, b) => { b.levels[0].stages[0].help = 'bank'; b.levels[0].stages[1].help = 'letters'; });
  assert.deepEqual(errors, []);
  assert.ok(res.notes.some((n) => /"bank" and "letters" are written as "tap" and "more"/.test(n)));
  const db = new Database(out, { readonly: true });
  assert.deepEqual(db.prepare('SELECT help FROM explore_review_stage WHERE level = 1 ORDER BY stage').pluck().all(), ['tap', 'more', 'none']);
  db.close();
});

test('make check: the makers get the blanks and the official version as fillBible; a question of a removed kind refuses the module', () => {
  const seen = [];
  const makers = stubMakers(10, (_steps, ctx) => seen.push({ section: ctx.section.section, open: ctx.bible.abbr, fill: ctx.fillBible?.abbr, blanks: ctx.blanks, text: ctx.fillBible?.text(1001001) }));
  assert.deepEqual(buildFolder(null, { makers }).errors, []);
  const a = seen.find((x) => x.section === 'a' && x.open === 'BSB');
  assert.equal(a.fill, 'KJV'); // the official version, whatever version is open
  assert.equal(a.text, TEXT.KJV[1001001]);
  assert.equal(a.blanks.bible, 'KJV');
  assert.deepEqual(a.blanks.verses[1001004], [[0, 'Perrin', 2], [3, 'walked', 2, 'c'], [6, 'Hill', 3]]);
  assert.deepEqual(a.blanks.slips, { 1001005: [3, 6, 9, 12, 16] });
  for (const kind of ['next', 'after', 'name', 'odd']) {
    failsWith(buildFolder(null, { makers: stubMakers(10, (steps, ctx) => { if (only(ctx)) steps[0].questions[0].maker = kind; }) }), 'section-made', { section: 'a', reason: `a "${kind}" question was made: that kind no longer exists` });
  }
  // A section without a blanks file is made without `blanks` and `fillBible`.
  const none = [];
  buildFolder((f) => { f.blanks = []; }, { makers: stubMakers(10, (_s, ctx) => none.push([ctx.blanks, ctx.fillBible])) });
  assert.ok(none.length && none.every(([b, f]) => b === undefined && f === undefined));
});

// --- one failing case per check -------------------------------------------------------------------------------
test('check: every listed section has a file', () => {
  failsWith(buildFolder((f) => { f.sections = f.sections.filter((x) => x.data.section !== 'b'); }), 'section-file-missing', { section: 'b', reason: 'has no file' });
});
test('check: every file belongs to a listed section', () => {
  failsWith(buildFolder((f) => { f.sections.push({ file: 'fixture.c.json', data: { ...sec(f, 'b'), section: 'c' } }); }), 'section-file-unlisted', { section: 'c', reason: 'not in the badge\'s section list' });
});
test('check: a file for a badge that badges.json does not list', () => {
  const r = buildFolder((f) => { f.sections.push({ file: 'other.a.json', data: { ...sec(f, 'a'), badge: 'kth.other' } }); });
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'section-file-unlisted');
  assert.match(r.errors[0].message, /badge "kth\.other", section "a": sections\/other\.a\.json is for a badge that badges\.json does not list/);
});
test('check: no section has two files', () => {
  failsWith(buildFolder((f) => { f.sections.push({ file: 'fixture.a-copy.json', data: JSON.parse(JSON.stringify(sec(f, 'a'))) }); }), 'section-file-duplicate', { section: 'a', reason: 'two files' });
});
test('check: a file that is not JSON', () => {
  const r = buildFolder((f) => { f.sections.push({ file: 'fixture.x.json', data: null, error: 'not valid JSON (oops)' }); });
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'section-json');
  assert.match(r.errors[0].message, /sections\/fixture\.x\.json: not valid JSON/);
});
test('check: badges.json is missing, has no badges or the wrong format', () => {
  const missing = join(tmp, 'empty-folder');
  mkdirSync(missing, { recursive: true });
  assert.throws(() => buildExplore({ contentPath: missing, artDir: fixtureArt, out: folderOut() }), (e) => e instanceof ExploreBuildError && /badges\.json/.test(e.message));
  assert.equal(buildFolder((f) => { f.badges = { format: 'explore-badges/2', badges: [] }; }).errors[0].code, 'content-shape');
  assert.equal(buildFolder((f) => { f.badges.format = 'explore-badges/1'; }).errors[0].code, 'badges-format');
});
test('check: each section file passes the section rules, and the error names badge, section and the item', () => {
  failsWith(buildFolder((f) => { sec(f, 'a').questions[0].wrong = ['x', 'y']; }), 'section-file', { section: 'a', reason: 'question q001: needs exactly three wrong choices' });
  failsWith(buildFolder((f) => { sec(f, 'a').format = 'explore-section/2'; }), 'section-file', { section: 'a', reason: 'not "explore-section/5"' });
  failsWith(buildFolder((f) => { sec(f, 'a').list.items = sec(f, 'a').list.items.slice(0, 3); delete sec(f, 'a').list.groups; }), 'section-file', { section: 'a', reason: 'list: 3 items; six or more are needed' });
  assert.ok(buildFolder((f) => { sec(f, 'a').list.items[3].verses = [1001002, 1001002]; }).errors.some((e) => /item e04: comes before e03 in the text/.test(e.message)));
  failsWith(buildFolder((f) => { sec(f, 'a').steps[0].recipe = 'order'; }), 'section-file', { section: 'a', reason: 'the only recipe is "whole"' });
  failsWith(buildFolder((f) => { sec(f, 'b').steps[0].range = [[1001007, 1001009], [1001011, 1001012]]; }), 'section-file', { section: 'b', reason: 'no know step covers 1 verses, from 1:10' });
  failsWith(buildFolder((f) => { sec(f, 'a').steps[2].range = [[1001003, 1001006]]; }), 'section-file', { section: 'a', reason: 'two know steps cover 1:3' });
  failsWith(buildFolder((_f, b) => { b.sections[0].passages = [[1001001, 1001005]]; }), 'section-file', { section: 'a', reason: 'passages: differ from badges.json' });
  failsWith(buildFolder((f) => { sec(f, 'a').quotes[0].speaker = 'nobody'; }), 'section-file', { section: 'a', reason: 'speaker "nobody" has no name in people' });
});
test('check: the file name matches badge and section', () => {
  failsWith(buildFolder((f) => { f.sections.find((x) => x.data.section === 'a').file = 'fixture.z.json'; }), 'section-file', { section: 'a', reason: 'name should be fixture.a.json' });
});
test('check: a person key has one name per badge and language', () => {
  failsWith(buildFolder((f) => { sec(f, 'a').people = { eve: 'Eve' }; sec(f, 'a').quotes[0].speaker = 'eve'; sec(f, 'b').people = { eve: 'Eva' }; }), 'person-conflict', { section: 'b', reason: 'person "eve" is named "Eva"' });
  assert.deepEqual(buildFolder((f) => { sec(f, 'b').people = { mira: 'Mira' }; }).errors, []);
  // A catalog entry names its person for the whole badge: a section that words it otherwise only gets a warning.
  const other = buildFolder((f) => { sec(f, 'b').people = { mira: 'Mirabel' }; });
  assert.deepEqual(other.errors, []);
  assert.ok(other.res.warnings.some((w) => w.code === 'person-name' && /the catalog's name "Mira" is used/.test(w.message)));
  const db = new Database(other.out, { readonly: true });
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'person' AND item = 'mira'").pluck().get(), 'Mira');
  db.close();
});

// --- the catalog -----------------------------------------------------------------------------------------------
test('check: every badge has a catalog, and a catalog belongs to a listed badge', () => {
  failsWith(buildFolder((f) => { f.catalogs = []; }), 'catalog-missing', { reason: 'has no catalog (catalogs/fixture.json)' });
  const r = buildFolder((f) => { f.catalogs.push({ file: 'other.json', data: { ...cat(f), badge: 'kth.other' } }); });
  assert.deepEqual(r.errors.map((e) => e.code), ['catalog-unlisted']);
  assert.deepEqual(buildFolder((f) => { f.catalogs.push({ file: 'fixture-2.json', data: JSON.parse(JSON.stringify(cat(f))) }); }).errors.map((e) => e.code), ['catalog-duplicate']);
  assert.deepEqual(buildFolder((f) => { f.catalogs[0] = { file: 'fixture.json', data: null, error: 'not valid JSON (x)' }; }).errors.map((e) => e.code).sort(), ['catalog-json', 'catalog-missing']);
});
test('check: an entry has a form in every verse it names', () => {
  failsWith(buildFolder((f) => { cat(f).entries[0].verses.push(1001012); }), 'catalog', { reason: 'catalog: mira: no form of it stands in 1:12' });
});
test('check: same and kin name entries, and same names the main entry', () => {
  failsWith(buildFolder((f) => { cat(f).entries[1].same = 'nope'; }), 'catalog', { reason: 'same: "nope" does not exist' });
  failsWith(buildFolder((f) => { cat(f).entries[1].kin = ['nope']; }), 'catalog', { reason: 'kin: "nope" does not exist' });
  failsWith(buildFolder((f) => { cat(f).entries[1].same = 'mira'; cat(f).entries[2].same = 'tomas'; }), 'catalog', { reason: 'same must name the main entry' });
});
test('check: catalog quotes are word for word and name an entry', () => {
  failsWith(buildFolder((f) => { cat(f).quotes[0].text.KJV = 'Bring the lamp oil here now'; }), 'catalog', { reason: 'KJV text is not word for word in the verse' });
  failsWith(buildFolder((f) => { cat(f).quotes[0].speaker = 'nobody'; }), 'catalog', { reason: 'speaker "nobody" is not an entry' });
});
test('check: a group of fewer than four entries is a warning; a missing form in a version is a warning', () => {
  const { res, errors } = buildFolder((f) => { cat(f).entries = cat(f).entries.filter((e) => e.key !== 'ola'); delete cat(f).entries[0].forms.BSB; cat(f).entries[1].verses = [1001002, 1001007]; });
  assert.deepEqual(errors, []);
  assert.ok(res.warnings.some((w) => /Lantern people: only 3 different entries/.test(w.message)), res.warnings.map((w) => w.message).join(' | '));
  assert.ok(res.warnings.some((w) => /mira: no form in BSB: not asked there/.test(w.message)));
});
test('check: a catalog version needs a Bible module uuid (a warning, its forms left out, in dev-partial)', () => {
  const add = (f) => { cat(f).entries[0].forms.ASV = ['Mira']; };
  failsWith(buildFolder(add), 'bible-uuid', { reason: 'no module_uuid for Bible "ASV"' });
  const { res, out } = buildFolder(add, { devPartial: true });
  assert.ok(res.warnings.some((w) => w.code === 'bible-uuid'));
  const db = new Database(out, { readonly: true });
  assert.equal(db.prepare("SELECT count(*) FROM explore_entry_form WHERE entry_key = 'mira'").pluck().get(), 2);
  db.close();
});

// --- stages ----------------------------------------------------------------------------------------------------
test('check: stage numbers rise', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[1].stage = 1; }), 'stages-order', { reason: 'position 2 says stage 1' });
});
test('check: at most three stages', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages.push({ ...b.levels[0].stages[2] }); }), 'stages-count', { reason: 'at most 3' });
});
test('check: needsReviews never falls', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[2].needsReviews = 1; }), 'stage-reviews-fall', { reason: 'lower than the stage before (2)' });
});
test('check: a star level has one stage', () => {
  failsWith(buildFolder((_f, b) => { b.levels[1].stages.push({ stage: 5, minutes: 8, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }); }), 'stages-star', { reason: 'exactly one stage' });
});
test('check: every level has stages', () => {
  failsWith(buildFolder((_f, b) => { delete b.levels[1].stages; }), 'stages-missing', { reason: 'level 2: no review stages' });
});
test('check: stage mix, help, minutes and gap are valid', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[0].mix = 'star'; }), 'stage-mix', { reason: 'mix "star"' });
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[0].help = 'hints'; }), 'stage-help', { reason: 'help "hints"' });
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[0].minutes = 0; }), 'stage-minutes', { reason: 'minutes must be a positive' });
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[0].gapDays = -1; }), 'stage-gap', { reason: 'gapDays' });
});
test('check: enough different questions for each stage (counted from what the makers make)', () => {
  // The stand-in makers make 10 questions a step: 50 in section a, 30 in b. 1.8 a minute: 45 minutes need 81.
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[2].minutes = 45; }, { makers: stubMakers(10) }), 'stage-pool', { reason: '45 minutes need about 81 different questions' });
  assert.deepEqual(buildFolder((_f, b) => { b.levels[0].stages[2].minutes = 44; }, { makers: stubMakers(10) }).errors, []);
  // Without makers the pools cannot be counted: skipped (with a note), never guessed.
  assert.deepEqual(buildFolder((_f, b) => { b.levels[0].stages[2].minutes = 400; }).errors, []);
});
test('check: reviewMinutes and minutes in badges.json are whole numbers in range', () => {
  failsWith(buildFolder((_f, b) => { b.sections[0].reviewMinutes = 40; }), 'review-minutes', { section: 'a', reason: 'from 3 to 15' });
  failsWith(buildFolder((_f, b) => { b.sections[0].minutes = 0; }), 'section-minutes', { section: 'a', reason: 'minutes in badges.json' });
  const ok = buildFolder((_f, b) => { b.sections[0].reviewMinutes = 10; });
  const db = new Database(ok.out, { readonly: true });
  assert.equal(db.prepare("SELECT review_minutes FROM explore_section WHERE section_key = 'a'").pluck().get(), 10);
  db.close();
});
test('check: the structure rules of the older content still apply to a folder', () => {
  failsWith(buildFolder((_f, b) => { b.sections[1].group = 'nope'; }), 'group-unknown', { section: 'b', reason: 'group "nope" does not exist' });
  failsWith(buildFolder((_f, b) => { b.levels[1].electives = 2; }), 'level-too-many', { reason: 'only 1 elective sections' });
  const art = buildFolder((_f, b) => { b.art = 'missing'; });
  assert.deepEqual(art.errors.map((e) => e.code), ['art-size', 'art-size']);
  assert.match(art.errors[0].message, /no 720px picture/);
});

// --- --dev-partial --------------------------------------------------------------------------------------------
test('dev-partial: without the option a folder with a missing section fails', () => {
  const r = buildFolder((f) => { f.sections = f.sections.filter((x) => x.data.section !== 'a'); });
  assert.deepEqual(r.errors.map((e) => e.code), ['section-file-missing']);
});
test('dev-partial: sections without a file are left out and the module still builds, with every clamp said', () => {
  const { res, out, errors } = buildFolder((f, b) => {
    f.sections = f.sections.filter((x) => x.data.section !== 'b');
    b.sections[1].after = [{ section: 'a', locked: true }];
  }, { devPartial: true });
  assert.deepEqual(errors, []);
  const notes = res.notes.join('\n');
  assert.match(notes, /DEV-PARTIAL build/);
  assert.match(notes, /1 of 2 sections present; left out: b/);
  assert.match(notes, /level 1 electives 1 -> 0 \(only 0 elective sections present\)/);
  assert.match(notes, /level 2 electives 1 -> 0/);
  assert.match(res.sizes.join('\n'), /kth\.fixture \(partial\)/);
  const db = new Database(out, { readonly: true });
  assert.deepEqual(db.prepare('SELECT section_key FROM explore_section').pluck().all(), ['a']);
  assert.equal(db.prepare('SELECT count(*) FROM explore_after').pluck().get(), 0);
  assert.equal(db.prepare('SELECT max(electives) FROM explore_level').pluck().get(), 0);
  assert.equal(db.prepare('SELECT content_version FROM module_info').pluck().get(), '1-partial');
  assert.equal(db.prepare('SELECT count(*) FROM explore_entry').pluck().get(), 9, 'the catalog stays whole');
  db.close();
});
test('dev-partial: a missing catalog is a note, not an error', () => {
  const { res, errors } = buildFolder((f) => { f.catalogs = []; }, { devPartial: true });
  assert.deepEqual(errors, []);
  assert.match(res.notes.join('\n'), /badge kth\.fixture: no catalog/);
});
test('dev-partial: an after row naming a missing section is dropped, a missing group minimum is clamped', () => {
  const { res, errors } = buildFolder((f, b) => {
    f.sections = f.sections.filter((x) => x.data.section !== 'a');
    b.sections[0].required = false; b.sections[1].required = false; b.levels[0].groupMinimums = { g1: 1 };
  }, { devPartial: true });
  assert.deepEqual(errors, []);
  assert.match(res.notes.join('\n'), /section b no longer comes after a \(not present\)/);
});
test('dev-partial: a stage pool the present sections cannot fill is a warning, not an error', () => {
  const { res, errors } = buildFolder((f, b) => { f.sections = f.sections.filter((x) => x.data.section !== 'b'); b.levels[0].stages[2].minutes = 30; b.levels[0].stages[1].minutes = 9; }, { devPartial: true, makers: stubMakers(10) });
  assert.deepEqual(errors, []);
  assert.ok(res.warnings.some((w) => w.code === 'stage-pool'), res.warnings.map((w) => w.message).join(' | '));
  assert.ok(res.warnings.every((w) => w.code === 'stage-pool'), res.warnings.map((w) => w.message).join(' | '));
});
test('dev-partial: a badge with no section file is left out; with no badge left the build fails', () => {
  const r = buildFolder((f) => { f.sections = []; }, { devPartial: true });
  assert.deepEqual(r.errors.map((e) => e.code), ['no-badges']);
});
test('dev-partial: only for a content folder', () => {
  const contentPath = join(tmp, 'old-for-partial.json');
  writeFileSync(contentPath, JSON.stringify(makeContent()));
  assert.throws(() => buildExplore({ contentPath, artDir: artDirFull, out: folderOut(), devPartial: true, verseText, bibleUuids: { KJV: KJV_UUID } }), (e) => e instanceof ExploreBuildError && /content folder/.test(e.message));
});

// --- the CLI on a folder ---------------------------------------------------------------------------------------
const CLI_UUIDS = ['--bible-uuid', `KJV=${KJV_UUID}`, '--bible-uuid', `BSB=${BSB_UUID}`];

/** A folder of two tiny Bible modules holding the invented verse text, as `--bibles` scans them. */
function makeBibleDir() {
  const dir = mkdtempSync(join(tmp, 'bibles-'));
  for (const [abbr, uuid] of [['KJV', KJV_UUID], ['BSB', BSB_UUID]]) {
    const db = new Database(join(dir, `bible_${abbr.toLowerCase()}.db`));
    db.exec('CREATE TABLE module_info (info_id INTEGER PRIMARY KEY, module_uuid TEXT, abbreviation TEXT, module_type TEXT); CREATE TABLE bible_verse (verse_id INTEGER PRIMARY KEY, text TEXT);');
    db.prepare('INSERT INTO module_info VALUES (1, ?, ?, ?)').run(uuid, abbr, 'bible');
    const ins = db.prepare('INSERT INTO bible_verse VALUES (?, ?)');
    for (const [id, text] of Object.entries(TEXT[abbr])) ins.run(Number(id), `<p>${text}</p>`);
    db.close();
  }
  return dir;
}

test('CLI: builds a folder with no Bible text (rules that need it skipped, with a note), prints the size line, exits 0', () => {
  const out = join(tmp, 'cli-folder', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', SYNTHETIC, '--art', fixtureArt, '--out', out, ...CLI_UUIDS], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /size: kth\.fixture: patch \d+\.\d h \(.+\), about \d+ weeks?; silver \d+ h/);
  assert.match(r.stdout, /"explore_step":8/);
  assert.match(r.stderr, /No Bible text given/);
  assert.ok(existsSync(out));
});
test('CLI: --bibles gives Bible text and uuids, and --makers runs the make check', () => {
  const stub = join(tmp, 'cli-makers.mjs');
  writeFileSync(stub, [
    'export const makeSection = (ctx) => ({ steps: ctx.section.steps.map((step, i) => ({ step, seconds: 60, questions: [{',
    "  maker: 'blanks', source: 'catalog', verses: [1001001],",
    "  count: i === 1 && ctx.bible.abbr === 'BSB' && process.env.THIN ? 3 : 9 }] })) });", ''].join('\n'));
  const out = join(tmp, 'cli-bibles', 'e.db');
  const args = [CLI, '--content', SYNTHETIC, '--art', fixtureArt, '--out', out, '--bibles', makeBibleDir(), '--makers', stub];
  const ok = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.doesNotMatch(ok.stderr, /No Bible text given|was not run/);
  assert.equal(new Database(out, { readonly: true }).prepare("SELECT count(*) FROM explore_entry_form").pluck().get(), 16);
  const thin = spawnSync(process.execPath, args.map((x) => (x === out ? join(tmp, 'cli-bibles-thin', 'e.db') : x)), { encoding: 'utf8', env: { ...process.env, THIN: '1' } });
  assert.notEqual(thin.status, 0);
  assert.match(thin.stderr, /badge "kth\.fixture", section "a": BSB step lantern-path: only 3 questions can be made/);
});
test('CLI: --skip-make-check leaves the rule out on purpose and says so', () => {
  const out = join(tmp, 'cli-skip', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', SYNTHETIC, '--art', fixtureArt, '--out', out, '--bibles', makeBibleDir(), '--skip-make-check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /make check was skipped on purpose/);
});
test('CLI: a failing folder exits non-zero, names badge, section and reason, and writes nothing', () => {
  const dir = join(tmp, 'cli-folder-bad-src');
  cpSync(SYNTHETIC, dir, { recursive: true });
  const file = join(dir, 'sections', 'fixture.a.json');
  const d = JSON.parse(readFileSync(file, 'utf8'));
  d.questions[0].wrong = ['x'];
  writeFileSync(file, JSON.stringify(d));
  const out = join(tmp, 'cli-folder-bad', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', dir, '--art', fixtureArt, '--out', out, ...CLI_UUIDS], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /badge "kth\.fixture", section "a": question q001: needs exactly three wrong choices/);
  assert.equal(existsSync(out), false);
});
test('CLI: a catalog naming a Bible with no uuid fails, naming the Bible', () => {
  const out = join(tmp, 'cli-no-uuid', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', SYNTHETIC, '--art', fixtureArt, '--out', out], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no module_uuid for Bible "KJV"/);
});
test('CLI: --dev-partial is named in the output', () => {
  const dir = join(tmp, 'cli-partial-src');
  cpSync(SYNTHETIC, dir, { recursive: true });
  rmSync(join(dir, 'sections', 'fixture.b.json'));
  const out = join(tmp, 'cli-partial', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', dir, '--art', fixtureArt, '--out', out, ...CLI_UUIDS, '--dev-partial'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /note: DEV-PARTIAL build/);
});
