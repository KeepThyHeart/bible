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
// The stepped format: a folder with badges.json and sections/
// =================================================================================================================
const SYNTHETIC = join(here, 'fixtures', 'synthetic');
const LIMITS = JSON.parse(readFileSync(join(SYNTHETIC, 'limits.json'), 'utf8'));
const fixtureArt = makeArtDir(['fixture-720.png', 'fixture-160.png', 'star-silver-160.png']);

/** The synthetic folder in memory: { badges, sections: [{ file, data }] }, deep-copied so a test may change it. */
function loadFolder() {
  const f = readContentDir(SYNTHETIC);
  return JSON.parse(JSON.stringify({ badges: f.badges, sections: f.sections }));
}
const sec = (folder, key) => folder.sections.find((x) => x.data.section === key).data;
let outN = 0;
const folderOut = () => join(tmp, `folder-${++outN}`, 'e.db');

function buildFolder(mutate, options = {}) {
  const folder = loadFolder();
  mutate?.(folder, folder.badges.badges[0]);
  const out = folderOut();
  try {
    const res = buildExplore({ folder, artDir: fixtureArt, out, limits: LIMITS, ...options });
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
  assert.match(res.notes.join('\n'), /No Bible text given/);
});

test('folder: the committed synthetic content is what the generator writes', () => {
  const dir = join(tmp, 'regen');
  const r = spawnSync(process.execPath, [join(here, 'fixtures', 'make-synthetic.mjs'), dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['badges.json', 'limits.json', 'sections/fixture.a.json', 'sections/fixture.b.json'])
    assert.equal(readFileSync(join(dir, f), 'utf8'), readFileSync(join(SYNTHETIC, f), 'utf8'), `${f} is out of date: run make-synthetic.mjs`);
});

test('folder: writes steps, questions, words, stages, sizes and one steps activity per section', () => {
  const { res, out } = buildFolder();
  const db = new Database(out, { readonly: true });
  assert.equal(res.counts.explore_step, 6);
  assert.equal(res.counts.explore_question, 23);
  assert.equal(res.counts.explore_question_text, 23);
  assert.equal(res.counts.explore_review_stage, 4);
  assert.deepEqual(db.prepare("SELECT step_key, stage, ranges, fill FROM explore_step WHERE section_key = 'a' ORDER BY sort_order").all().map((r) => [r.step_key, r.stage, r.ranges, r.fill]), [
    ['lantern-path', 'know', '[[1001001,1001004]]', '[{"kind":"blanks","count":2,"help":"bank"}]'],
    ['keys', 'verses', '[[1001001,1001006]]', '[{"kind":"blanks","count":2,"help":"bank","from":"key"},{"kind":"blanks","count":1,"help":"letters","from":"key"}]'],
    ['check', 'check', '[[1001001,1001006]]', '[{"kind":"review","count":2}]'],
  ]);
  assert.deepEqual({ ...db.prepare("SELECT kind, tier, spare, data FROM explore_question WHERE question_key = 'q003' AND section_key = 'a'").get() },
    { kind: 'sequence', tier: 2, spare: 0, data: '{"verses":[[1001001,1001003]],"itemVerses":[[1001001,1001001],[1001002,1001002],[1001003,1001003]]}' });
  assert.equal(db.prepare("SELECT spare FROM explore_question WHERE section_key = 'b' AND question_key = 'q005'").pluck().get(), 1);
  const body = JSON.parse(db.prepare("SELECT body FROM explore_question_text WHERE section_key = 'a' AND question_key = 'q001' AND lang = 'en'").pluck().get());
  assert.deepEqual(Object.keys(body), ['ask', 'right', 'wrong', 'typed', 'why']);
  assert.deepEqual({ ...db.prepare("SELECT minutes, review_minutes, revision FROM explore_section WHERE section_key = 'a'").get() }, { minutes: 9, review_minutes: 5, revision: 1 });
  assert.deepEqual(db.prepare('SELECT level, stage, minutes, mix, help, needs_reviews, gap_days FROM explore_review_stage ORDER BY level, stage').all().map((r) => Object.values(r).join(',')),
    ['1,1,6,sections,bank,1,0', '1,2,8,mixed,letters,2,2', '1,3,10,book,none,3,2', '2,1,8,star,none,3,0']);
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'step' AND item = 'a/lantern-path' AND lang = 'en' AND field = 'title'").pluck().get(), 'The lantern path');
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'section' AND item = 'b' AND field = 'title'").pluck().get(), 'The harbor at dawn');
  // An older app reads one activity of an unknown kind per section, and so shows "Needs a newer version of the app".
  assert.deepEqual(db.prepare('SELECT section_key, activity_key, kind FROM explore_activity ORDER BY section_key').all().map((r) => `${r.section_key}:${r.activity_key}:${r.kind}`), ['a:steps:steps', 'b:steps:steps']);
  assert.equal(db.prepare("SELECT count(*) FROM explore_activity WHERE kind <> 'steps'").pluck().get(), 0);
  db.close();
});

test('folder: connected ranges and whole quotes are stored', () => {
  const { out } = buildFolder((f) => {
    const a = sec(f, 'a');
    a.connected = [{ range: [1001007, 1001008], about: 'a neighbor' }];
    a.people = { mira: 'Mira' };
    a.quotes = [{ key: 'say', verse: 1001003, speaker: 'mira', whole: true }];
  });
  const db = new Database(out, { readonly: true });
  assert.deepEqual(db.prepare("SELECT role, verse_start, verse_end FROM explore_range WHERE section_key = 'a' AND role = 'connected'").all().map((r) => ({ ...r })), [{ role: 'connected', verse_start: 1001007, verse_end: 1001008 }]);
  assert.deepEqual({ ...db.prepare('SELECT quote_key, whole FROM explore_quote').get() }, { quote_key: 'say', whole: 1 });
  assert.equal(db.prepare("SELECT text FROM explore_string WHERE scope = 'person' AND item = 'mira'").pluck().get(), 'Mira');
  db.close();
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
test('check: badges.json is missing or has no badges', () => {
  const missing = join(tmp, 'empty-folder');
  mkdirSync(missing, { recursive: true });
  assert.throws(() => buildExplore({ contentPath: missing, artDir: fixtureArt, out: folderOut() }), (e) => e instanceof ExploreBuildError && /badges\.json/.test(e.message));
  const r = buildFolder((f) => { f.badges = { badges: [] }; });
  assert.equal(r.errors[0].code, 'content-shape');
});
test('check: each section file passes the section rules, and the error names badge, section and step', () => {
  const r = buildFolder(null, { limits: undefined });
  assert.ok(r.errors.length >= 6, 'the default limits want 10 to 15 questions in a step');
  assert.ok(r.errors.every((e) => e.code === 'section-file' && /badge "kth\.fixture", section "[ab]": step /.test(e.message)));
  failsWith(buildFolder((f) => { sec(f, 'a').questions[0].wrong = ['x', 'y']; }), 'section-file', { section: 'a', reason: 'question q001: needs exactly three wrong choices' });
});
test('check: the file name matches badge and section', () => {
  failsWith(buildFolder((f) => { f.sections.find((x) => x.data.section === 'a').file = 'fixture.z.json'; }), 'section-file', { section: 'a', reason: 'file name should be fixture.a.json' });
});
test('check: a person key has one name per badge and language', () => {
  failsWith(buildFolder((f) => { sec(f, 'a').people = { eve: 'Eve' }; sec(f, 'b').people = { eve: 'Eva' }; }), 'person-conflict', { section: 'b', reason: 'person "eve" is named "Eva"' });
  assert.deepEqual(buildFolder((f) => { sec(f, 'a').people = { eve: 'Eve' }; sec(f, 'b').people = { eve: 'Eve' }; }).errors.filter((e) => e.code === 'person-conflict'), []);
  assert.deepEqual(buildFolder((f) => { f.badges.badges[0].people = { en: { eve: 'Eve' } }; sec(f, 'b').people = { eve: 'Eva' }; }).errors.map((e) => e.code), ['person-conflict']);
});
test('check: stages run 1, 2, 3 in order', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[1].stage = 3; }), 'stages-order', { reason: 'position 2 says stage 3' });
});
test('check: at most three stages', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages.push({ ...b.levels[0].stages[2] }); }), 'stages-count', { reason: 'at most 3' });
});
test('check: needsReviews never falls', () => {
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[2].needsReviews = 1; }), 'stage-reviews-fall', { reason: 'lower than the stage before (2)' });
});
test('check: a star level has one stage', () => {
  failsWith(buildFolder((_f, b) => { b.levels[1].stages.push({ minutes: 8, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }); }), 'stages-star', { reason: 'exactly one stage' });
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
test('check: enough different questions for each stage', () => {
  // 2.4 questions a minute: 14 minutes need 34, and the two sections hold 32 (22 written + 10 made)
  failsWith(buildFolder((_f, b) => { b.levels[0].stages[2].minutes = 14; }), 'stage-pool', { reason: '14 minutes need about 34 different questions' });
  const ok = buildFolder((_f, b) => { b.levels[0].stages[2].minutes = 13; });
  assert.deepEqual(ok.errors, []);
});
test('check: spare questions are not part of a stage pool', () => {
  // 13 minutes need 32 questions and the sections hold exactly 32 ... until one more question is made a spare (asked in replays only)
  failsWith(buildFolder((f, b) => { b.levels[0].stages[2].minutes = 13; sec(f, 'b').questions[0].spare = true; }, { limits: { ...LIMITS, STEP_Q: [5, 15] } }), 'stage-pool', { reason: 'level 1 stage 3: 13 minutes need about 32 different questions' });
});
test('check: target.reviewMinutes is a whole number from 3 to 15', () => {
  failsWith(buildFolder((f) => { sec(f, 'a').target.reviewMinutes = 40; }), 'review-minutes', { section: 'a', reason: 'from 3 to 15' });
  const ok = buildFolder((f) => { sec(f, 'a').target.reviewMinutes = 10; });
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
  db.close();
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
  const { res, errors } = buildFolder((f, b) => { f.sections = f.sections.filter((x) => x.data.section !== 'b'); b.levels[0].stages[2].minutes = 10; b.levels[0].stages[1].minutes = 9; }, { devPartial: true });
  assert.deepEqual(errors, []);
  assert.ok(res.warnings.length >= 1 && res.warnings.every((w) => w.code === 'stage-pool'), res.warnings.map((w) => w.message).join(' | '));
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
test('CLI: builds a folder, prints the size line, exits 0', () => {
  const out = join(tmp, 'cli-folder', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', SYNTHETIC, '--art', fixtureArt, '--out', out, '--limits', join(SYNTHETIC, 'limits.json')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /size: kth\.fixture: patch \d+\.\d h \(.+\), about \d+ weeks?; silver \d+ h/);
  assert.match(r.stdout, /"explore_step":6/);
  assert.ok(existsSync(out));
});
test('CLI: a failing folder exits non-zero, names badge, section and reason, and writes nothing', () => {
  const out = join(tmp, 'cli-folder-bad', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', SYNTHETIC, '--art', fixtureArt, '--out', out], { encoding: 'utf8' }); // default limits: steps are too small
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /badge "kth\.fixture", section "a": step lantern-path: 6 questions; 10 to 15 are wanted/);
  assert.equal(existsSync(out), false);
});
test('CLI: --dev-partial is named in the output', () => {
  const dir = join(tmp, 'cli-partial-src');
  cpSync(SYNTHETIC, dir, { recursive: true });
  rmSync(join(dir, 'sections', 'fixture.b.json'));
  const out = join(tmp, 'cli-partial', 'e.db');
  const r = spawnSync(process.execPath, [CLI, '--content', dir, '--art', fixtureArt, '--out', out, '--limits', join(SYNTHETIC, 'limits.json'), '--dev-partial'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /note: DEV-PARTIAL build/);
});

// --- real content (not committed): EXPLORE_FLOOD_SECTION = the flood section file, EXPLORE_BIBLES = a folder of bible_*.db
test('the real flood section builds (skipped without EXPLORE_FLOOD_SECTION and EXPLORE_BIBLES)', { skip: !process.env.EXPLORE_FLOOD_SECTION || !process.env.EXPLORE_BIBLES }, () => {
  const data = JSON.parse(readFileSync(process.env.EXPLORE_FLOOD_SECTION, 'utf8'));
  const stage = (minutes, mix, help, needsReviews, gapDays) => ({ minutes, mix, help, needsReviews, gapDays });
  const folder = {
    badges: { badges: [{
      key: 'kth.genesis', version: 2, books: [1], title: { en: 'Genesis' }, difficulty: 'easy', art: 'fixture',
      groups: [{ key: 'beginnings', title: { en: 'The beginnings' } }],
      levels: [{ level: 1, electives: 0, stages: [stage(40, 'sections', 'bank', 1, 0), stage(40, 'mixed', 'letters', 2, 2), stage(40, 'book', 'none', 3, 2)] }],
      sections: [{ key: 'flood', group: 'beginnings', required: true }],
    }] },
    sections: [{ file: 'genesis.flood.json', data }],
  };
  const out = folderOut();
  const res = buildExplore({ folder, artDir: fixtureArt, out, modulesDir: process.env.EXPLORE_BIBLES, bibleUuids: { KJV: KJV_UUID } });
  assert.equal(res.counts.explore_step, data.steps.length);
  assert.equal(res.counts.explore_question, data.questions.length);
  assert.equal(res.notes.some((n) => /No Bible text given/.test(n)), false);
});
