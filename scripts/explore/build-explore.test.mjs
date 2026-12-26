// node --test scripts/explore/build-explore.test.mjs
// Synthetic fixtures only: nothing from the real draft content or art is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExploreBuildError, buildExplore, checkContent, readArtDir } from './build-explore.mjs';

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
