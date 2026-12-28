// node --test scripts/explore/section-checks.test.mjs
// The section and catalog rules with an injected Bible text provider. Invented wording only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCatalog, checkSection, hits } from './section-checks.mjs';
import { BIBLES, versesOf } from './fixtures/synthetic-bible.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'synthetic');
const load = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const a = () => load('sections/fixture.a.json');
const b = () => load('sections/fixture.b.json');
const catalog = () => load('catalogs/fixture.json');
const badges = () => load('badges.json').badges[0];
const meta = (key) => badges().sections.find((s) => s.key === key);
const withText = { versesOf, bibles: BIBLES };
const run = (d, key = 'a', o = withText) => checkSection(d, { ...o, fileName: `fixture.${key}.json`, meta: meta(key) });
const has = (list, re) => list.some((m) => re.test(m));

test('the synthetic sections and catalog pass, with and without Bible text', () => {
  for (const o of [{}, withText]) {
    for (const [d, key] of [[a(), 'a'], [b(), 'b']]) {
      const r = run(d, key, o);
      assert.deepEqual(r.errors, []);
      assert.deepEqual(r.warnings, []);
    }
    const c = checkCatalog(catalog(), { ...o, fileName: 'fixture.json' });
    assert.deepEqual(c.errors, []);
    assert.deepEqual(c.warnings, []);
  }
});

test('without a text provider the rules that need verse text are skipped, with one note', () => {
  const r = run(a(), 'a', {});
  assert.equal(r.stats.textChecked, false);
  assert.equal(r.lines.filter((l) => /no Bible text was given/.test(l)).length, 1);
  assert.match(r.lines[0], /\? verses/);
  const d = a();
  d.questions[0].verses = [[1001013, 1001013]];
  assert.ok(has(run(d, 'a', {}).errors, /neither in the passage nor connected/)); // outside the passage: found without text
  assert.equal(has(run(d, 'a', {}).errors, /does not exist in the KJV/), false);   // that a verse exists needs the text
  assert.ok(has(run(d, 'a', withText).errors, /1:13 does not exist in the KJV/));
});

test('the format, the name, the keys and the revision', () => {
  const d = a();
  d.format = 'explore-section/2'; d.revision = 0; d.section = 'A b';
  const r = run(d);
  assert.ok(has(r.errors, /file: format is "explore-section\/2", not "explore-section\/3"/));
  assert.ok(has(r.errors, /revision must be 1 or more/));
  assert.ok(has(r.errors, /section key may hold only/));
  assert.ok(has(checkSection(a(), { fileName: 'x.json' }).errors, /name should be fixture\.a\.json/));
});

test('passages must equal the ones in badges.json; the step count is a warning', () => {
  assert.ok(has(checkSection(a(), { meta: { ...meta('a'), passages: [[1001001, 1001005]] } }).errors, /passages: differ from badges\.json/));
  assert.ok(has(checkSection(a(), { meta: { ...meta('a'), steps: 7 } }).warnings, /5 steps; badges\.json says 7/));
});

test('steps: stages in order, one check step last, recipes, know steps cover the passage once, with different titles', () => {
  let d = a(); d.steps.reverse();
  assert.ok(has(run(d).errors, /exactly one check step, the last one/));
  d = a(); delete d.steps[2].recipe; delete d.steps[3].recipe;
  assert.ok(has(run(d).errors, /step order: recipe must be order, names, closer/));
  assert.ok(has(run(d).errors, /step keys: recipe must be help or memory/));
  d = a(); d.steps[3].stage = 'understand'; d.steps[3].recipe = 'closer'; d.steps[2].stage = 'verses'; d.steps[2].recipe = 'help';
  assert.ok(has(run(d).errors, /comes after a later stage/));
  d = a(); d.steps[1].title = d.steps[0].title;
  assert.ok(has(run(d).errors, /two know steps have the same title/));
  d = a(); d.steps[1].range = [[1001005, 1001006]];
  assert.ok(has(run(d, 'a').warnings, /no know step covers 1 verses/)); // a is required: only a warning
  d = b(); d.steps[1].range = [[1001011, 1001012]];
  assert.ok(has(run(d, 'b').errors, /no know step covers 1 verses, from 1:10/));
  d = a(); d.steps[1].range = [[1001003, 1001006]];
  assert.ok(has(run(d).errors, /two know steps cover 1:3/));
  d = a(); d.steps.push({ key: 'extra', stage: 'check' });
  assert.ok(has(run(d).errors, /exactly one check step/));
});

test('list: six or more lines, in verse order, inside the passage, with a type', () => {
  let d = a(); d.list.items = d.list.items.slice(0, 4);
  assert.ok(has(run(d).errors, /list: 4 items; six or more are needed/));
  d = a(); d.list.type = 'facts';
  assert.ok(has(run(d).errors, /list: type must be events or thoughts/));
  d = a(); d.list.items[4].verses = [1001002, 1001002];
  assert.ok(has(run(d).errors, /item e05: comes before e04 in the text; reorder, or mark it "unordered"/));
  d.list.items[4].unordered = true;
  assert.equal(has(run(d).errors, /comes before/), false);
  d = a(); d.list.items[5].verses = [1001007, 1001007];
  assert.ok(has(run(d).errors, /item e06: lies outside the passage/));
  d = a(); d.list.items[1].key = 'e01';
  assert.ok(has(run(d).errors, /key missing or used twice/));
  d = a(); d.list.items[1].text = '';
  assert.ok(has(run(d).errors, /item e02: text is empty/));
});

test('list: shared verses and near-repeats are warnings', () => {
  let d = a(); d.list.items[1].verses = [1001001, 1001002];
  assert.ok(has(run(d).warnings, /item e02: shares verses with e01/));
  d = a(); d.list.items[1].text = 'Mira fills the oil jars again';
  assert.ok(has(run(d).warnings, /item e02: reads much like e01/));
});

test('written: one right and three different wrong choices, support verses inside the passage or shown', () => {
  let d = a(); d.questions[0].wrong = ['x', 'y'];
  assert.ok(has(run(d).errors, /question q001: needs exactly three wrong choices/));
  d = a(); d.questions[0].wrong[0] = d.questions[0].right;
  assert.ok(has(run(d).errors, /two choices are the same/));
  d = a(); d.questions[0].kind = 'truefalse';
  assert.ok(has(run(d).errors, /only choice questions are written now/));
  d = a(); d.questions[0].verses = [[1001009, 1001009]];
  assert.ok(has(run(d).errors, /neither in the passage nor connected/));
  d = a(); d.connected = [{ range: [1001009, 1001010], about: 'elsewhere' }]; d.questions[0].verses = [[1001009, 1001009]];
  assert.ok(has(run(d).errors, /a question on a connected passage must show it/));
  d.questions[0].show = [1001009, 1001010];
  assert.equal(has(run(d).errors, /must show it|neither in the passage/), false);
  d = a(); d.questions[0].step = 'nowhere';
  assert.ok(has(run(d).errors, /step "nowhere" does not exist/));
  d = a(); d.questions[1].id = 'q001';
  assert.ok(has(run(d).errors, /id must look like q001 and be used once/));
  d = a(); d.questions[0].ask = 'What is in Genesis 1:3?';
  assert.ok(has(run(d).errors, /gives a chapter and verse/));
  d = a(); d.questions[0].ask = 'Which KJV word is it?';
  assert.ok(has(run(d).errors, /names a Bible version/));
});

test('written: wording warnings (length, giveaway, straight quotes, repeats, too many)', () => {
  let d = a(); d.questions[0].right = 'The oil jars filled to the brim at the river early';
  d.questions[0].wrong = ['Bread', 'Water', 'Lamps'];
  assert.ok(has(run(d).warnings, /right answer is much longer than the others/));
  d = a(); d.questions[0].ask = 'What did Mira fill with oil jars?';
  assert.ok(has(run(d).warnings, /the question holds a word of the answer/));
  d = a(); d.questions[0].why = "It's the oil jars.";
  assert.ok(has(run(d).warnings, /uses a straight quote/));
  d = a(); d.questions[1].ask = d.questions[0].ask; d.questions[1].right = d.questions[0].right;
  assert.ok(has(run(d).errors, /repeats q001/));
  d = a(); d.questions = Array.from({ length: 13 }, (_, i) => ({ ...a().questions[0], id: `q${String(i + 1).padStart(3, '0')}`, ask: `Question number ${i} about distinct ${'word'.repeat(i + 1)}`, right: `Answer${i} unique${i}` }));
  assert.ok(has(run(d).warnings, /13 written; 12 at most are wanted/));
});

test('quotes: a speaker needs a name, the verse must be inside the passage', () => {
  let d = a(); d.quotes[0].speaker = 'nobody';
  assert.ok(has(run(d).errors, /speaker "nobody" has no name in people/));
  d = a(); d.quotes[0].verse = 1001007;
  assert.ok(has(run(d).errors, /lies outside the passage/));
});

test('noPlace ranges must lie inside the passage', () => {
  let d = a(); d.noPlace = [[1001002, 1001003]];
  assert.ok(!has(run(d).errors, /noPlace/));
  d = a(); d.noPlace = [[1001007, 1001008]];
  assert.ok(has(run(d, 'a', {}).errors, /noPlace: .*lies outside the passage|lies outside the passage/));
});

test('key verses: three to six wanted', () => {
  const d = a(); d.keyVerses = [[1001001, 1001001]];
  assert.ok(has(run(d).warnings, /keyVerses: 1 verses; 3 to 6 are wanted/));
});

test('ranges: must exist in the KJV, stay in one book, end after they start', () => {
  const d = a(); d.passages = [[1001001, 1001013]]; d.keyVerses = [[1001001, 1001001]];
  assert.ok(has(run(d).errors, /1:13 does not exist in the KJV/));
  d.passages = [[1001006, 1001001]];
  assert.ok(has(run(d).errors, /range ends before it starts/));
  d.passages = [[1001001, 2001001]];
  assert.ok(has(run(d).errors, /range crosses into another book/));
});

// ---- the catalog -----------------------------------------------------------------------------------------------
test('catalog: format, name, keys, types, groups', () => {
  let c = catalog(); c.format = 'explore-catalog/0';
  assert.ok(has(checkCatalog(c, withText).errors, /not "explore-catalog\/1"/));
  assert.ok(has(checkCatalog(catalog(), { fileName: 'other.json' }).errors, /name should be fixture\.json/));
  c = catalog(); c.entries[1].key = 'mira';
  assert.ok(has(checkCatalog(c, withText).errors, /mira: key used twice/));
  c = catalog(); c.entries[0].type = 'angel';
  assert.ok(has(checkCatalog(c, withText).errors, /unknown type angel/));
  c = catalog(); c.entries[0].verses = [];
  assert.ok(has(checkCatalog(c, withText).errors, /mira: no verses/));
  c = catalog(); c.entries = c.entries.filter((e) => e.key !== 'ola');
  assert.ok(has(checkCatalog(c, withText).warnings, /person\/Lantern people: only 3 different entries; four are needed/));
});

test('catalog: a quiet entry does not count toward a group, an entry that is the same as another counts once', () => {
  const c = catalog(); c.entries[3].quiet = true;
  assert.ok(has(checkCatalog(c, withText).warnings, /only 3 different entries/));
  const d = catalog(); d.entries[3].same = 'mira';
  assert.ok(has(checkCatalog(d, withText).warnings, /only 3 different entries/));
});

test('catalog: a form must stand in every verse of the entry, in at least one version', () => {
  const c = catalog(); c.entries[0].verses.push(1001003);
  assert.ok(has(checkCatalog(c, withText).errors, /mira: no form of it stands in 1:3/));
  const d = catalog(); d.entries[0].forms.BSB = ['Mirabel']; // KJV still has it: no error
  assert.deepEqual(checkCatalog(d, withText).errors, []);
});

test('catalog: forms are matched as whole words, names by capital, things in any case', () => {
  const person = { type: 'person', forms: { KJV: ['Mira'] } };
  assert.equal(hits(person, 'Miranda and Mira', 'KJV').length, 1);
  assert.equal(hits(person, 'mira', 'KJV').length, 0);
  assert.equal(hits({ type: 'thing', forms: { KJV: ['oil'] } }, 'Oil and oil', 'KJV').length, 2);
  assert.equal(hits({ type: 'place', forms: { KJV: ['Gull Hill'] } }, 'on Gull  Hill', 'KJV').length, 1);
  assert.equal(hits(person, 'Mira', 'ASV').length, 0);
});

test('catalog: quotes are word for word in the verse of each version and name an entry', () => {
  const c = catalog(); c.quotes[0].text.BSB = 'Bring the lamps at once';
  assert.ok(has(checkCatalog(c, withText).errors, /s1001003: BSB text is not word for word in the verse/));
  assert.ok(has(checkCatalog({ ...catalog(), quotes: [{ ...catalog().quotes[0], speaker: 'nobody' }] }, withText).errors, /speaker "nobody" is not an entry/));
});
