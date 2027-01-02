// node --test scripts/explore/section-checks.test.mjs
// The section and catalog rules with an injected Bible text provider. Invented wording only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCatalog, checkSection, hits } from './section-checks.mjs';
import { BIBLES, versesOf } from './fixtures/synthetic-bible.mjs';
import { markRows, parseBlanks, parseSlips } from './blanks.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'synthetic');
const load = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const a = () => load('sections/fixture.a.json');
const b = () => load('sections/fixture.b.json');
const catalog = () => load('catalogs/fixture.json');
const badges = () => load('badges.json').badges[0];
const meta = (key) => badges().sections.find((s) => s.key === key);
const withText = { versesOf, bibles: BIBLES };
const blankText = (key) => readFileSync(join(dir, 'blanks', `fixture.${key}.txt`), 'utf8');
const run = (d, key = 'a', o = withText) => checkSection(d, { ...o, fileName: `fixture.${key}.json`, meta: meta(key) });
const runB = (d, blanks, key = 'a') => checkSection(d, { ...withText, fileName: `fixture.${key}.json`, meta: meta(key), blanks });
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
  assert.ok(has(r.errors, /file: format is "explore-section\/2", not "explore-section\/5"/));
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
  d = a(); d.steps[0].recipe = 'order';
  assert.ok(has(run(d).errors, /step order: the only recipe is "whole"/));
  d = a(); d.steps[1].stage = 'verses';
  assert.ok(has(run(d).errors, /comes after a later stage/));
  d = a(); d.steps.splice(1, 0, { key: 'order2', stage: 'outline' });
  assert.ok(has(run(d).errors, /a second outline step/));
  d = a(); d.steps[2].title = d.steps[1].title;
  assert.ok(has(run(d).errors, /two know steps have the same title/));
  d = a(); d.steps[2].range = [[1001005, 1001006]];
  assert.ok(has(run(d, 'a').warnings, /no know step covers 1 verses/)); // a is required: only a warning
  d = b(); d.steps[0].range = [[1001007, 1001009], [1001011, 1001012]];
  assert.ok(has(run(d, 'b').errors, /no know step covers 1 verses, from 1:10/));
  d = a(); d.steps[2].range = [[1001003, 1001006]];
  assert.ok(has(run(d).errors, /two know steps cover 1:3/));
  d = a(); d.steps.push({ key: 'extra', stage: 'check' });
  assert.ok(has(run(d).errors, /exactly one check step/));
});

test('the order is learned in an outline step or in one whole know step, never both or neither', () => {
  let d = a(); d.steps.splice(0, 1);
  assert.ok(has(run(d).errors, /the order is learned in an outline step, or in the one know step with recipe "whole"/));
  d = b(); d.steps.unshift({ key: 'order', stage: 'outline' });
  assert.ok(has(run(d, 'b').errors, /the order is learned in an outline step/));
  d = a(); d.steps[1].recipe = 'whole'; d.steps.splice(0, 1);
  assert.ok(has(run(d).errors, /recipe "whole" is for a section with one know step/));
  d = b(); d.steps[0].stage = 'connect'; d.steps[0].recipe = 'whole';
  assert.ok(has(run(d, 'b').errors, /the only recipe is "whole", on the one know step/));
});

test('was lists keys of earlier steps that are no step of today', () => {
  assert.deepEqual(run(a()).errors, []); // the fixture has one step with was
  let d = a(); d.steps[3].was = [];
  assert.ok(has(run(d).errors, /"was" must list step keys/));
  d = a(); d.steps[3].was = ['check'];
  assert.ok(has(run(d).errors, /"was" names check, a step of today/));
  d = a(); d.steps[3].was = ['Bad Key'];
  assert.ok(has(run(d).errors, /"was" must list step keys/));
});

test('groups: a long list needs parts, each line once in order, with titles that differ', () => {
  let d = a(); d.list.groups.pop();
  assert.ok(has(run(d).errors, /groups: must hold every line of the list once/) || has(run(d).errors, /groups: needs 3 to 8 parts/));
  d = a(); d.list.groups[1].items.reverse();
  assert.ok(has(run(d).errors, /groups: must hold every line of the list once, in the order of the list/));
  d = a(); d.list.groups[1].title = d.list.groups[0].title;
  assert.ok(has(run(d).errors, /part g2: its words are all in g1: the parts overlap/));
  d = a(); d.list.groups[2].key = 'g1';
  assert.ok(has(run(d).errors, /part g1: key must look like g1 and be used once/));
  d = a(); d.list.groups[0].items = [];
  assert.ok(has(run(d).errors, /part g1: has no lines/));
  // Nine lines or more need them; fewer may go without.
  d = a(); delete d.list.groups;
  assert.deepEqual(run(d).errors, []);
  d = a();
  d.list.items = Array.from({ length: 9 }, (_, i) => ({ key: `e0${i + 1}`, text: `Line ${i + 1} ${'abcdefghi'[i]}x`, verses: [1001001 + (i % 6), 1001001 + (i % 6)], unordered: true }));
  delete d.list.groups;
  assert.ok(has(run(d).errors, /list: 9 lines need "groups"/));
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

test('list: lines must not overlap, in verses or in words', () => {
  let d = a(); d.list.items[1].verses = [1001001, 1001002];
  assert.ok(has(run(d).errors, /item e02: shares verses with e01: lines of the list must not overlap/));
  d.list.items[1].unordered = true; // a line told out of order is never compared with the others
  assert.equal(has(run(d).errors, /shares verses/), false);
  d = a(); d.list.items[3].verses = [1001002, 1001004];
  assert.ok(has(run(d).errors, /item e04: shares verses with e02/)); // not only the line before
  d = a(); d.list.items[0].text = 'Mira fills oil jars lamps bread'; d.list.items[1].text = 'Mira fills oil jars lamps wicks';
  assert.ok(has(run(d).warnings, /item e02: reads much like e01/));
  d = a(); d.list.items[1].text = 'Mira fills the oil jars again';
  assert.ok(has(run(d).errors, /item e02: its words are all in e01/));
  d = a(); d.list.items[0].text = 'God creates man'; d.list.items[1].text = 'God creates land animals and man';
  assert.ok(has(run(d).errors, /item e02: its words are all in e01/));
});

test('written: one right and three different wrong choices, support verses inside the passage or shown', () => {
  let d = a(); d.questions[0].wrong = ['x', 'y'];
  assert.ok(has(run(d).errors, /question q001: needs exactly three wrong choices/));
  d = a(); d.questions[0].wrong[0] = d.questions[0].right;
  assert.ok(has(run(d).errors, /two choices are the same/));
  d = a(); d.questions[0].kind = 'truefalse';
  assert.ok(has(run(d).errors, /only choice and match questions are written/));
  d = a(); d.questions[0].explain = 'yes';
  assert.ok(has(run(d).errors, /"explain" must be true or false/));
  d = a(); d.questions[0].explain = true;
  assert.deepEqual(run(d).errors, []);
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

// ---- match questions ----------------------------------------------------------------------------------------------
test('match: 3 to 5 pairs, different sides, short sides, rights not alike', () => {
  const m = () => { const d = a(); return [d, d.questions.find((q) => q.kind === 'match')]; };
  assert.deepEqual(run(a()).errors, []);
  let [d, q] = m(); q.pairs = q.pairs.slice(0, 2);
  assert.ok(has(run(d).errors, /question m01: needs 3 to 5 pairs/));
  [d, q] = m(); q.pairs = [...q.pairs, ['Ola', 'Ties up the boat'], ['Mira', 'Lights the lantern'], ['Tomas', 'Sings on the hill']];
  assert.ok(has(run(d).errors, /needs 3 to 5 pairs/));
  [d, q] = m(); q.pairs[1][0] = 'mira';
  assert.ok(has(run(d).errors, /two left sides are the same/));
  [d, q] = m(); q.pairs[1][1] = 'Fills the oil jars';
  assert.ok(has(run(d).errors, /two right sides are the same/));
  [d, q] = m(); q.pairs[1][1] = 'Fills the jars with oil';
  assert.ok(has(run(d).errors, /right sides .* are alike/));
  [d, q] = m(); q.pairs[0][0] = 'A name that is much too long to be a left side';
  assert.ok(has(run(d).errors, /left side .* is over 30 characters/));
  [d, q] = m(); q.pairs[0][1] = 'A right side that goes on and on and on and on and on and on and on';
  assert.ok(has(run(d).errors, /right side .* is over 60 characters/));
  [d, q] = m(); q.id = 'q009';
  assert.ok(has(run(d).errors, /id must look like m01/));
  [d, q] = m(); q.ask = 'Which one goes with which?'; q.why = '';
  assert.ok(has(run(d).errors, /why is empty/));
});

// ---- blanks ------------------------------------------------------------------------------------------------------
test('blanks: the synthetic files pass and give the marks the builder writes', () => {
  const r = runB(a(), blankText('a'));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.blanks.verses[1001004], [[0, 'Perrin', 2], [3, 'walked', 2, 'c'], [6, 'Hill', 3]]);
  assert.deepEqual(r.blanks.slips[1001005], [3, 6, 9, 12, 16]);
  assert.equal(r.stats.blankLines, 6);
  assert.ok(has(runB(a(), null).warnings, /has no blanks file/));
});

test('blanks: the text must be the KJV when the brackets are removed, a mark one whole word', () => {
  const t = blankText('a');
  assert.ok(has(runB(a(), t.replace('[Mira] the keeper', '[Mira] a keeper')).errors, /blanks 1:1: text is not the KJV word for word \(at word 2: "a" for "the"\)/));
  assert.ok(has(runB(a(), t.replace('[Tomas] the baker', '[Tomas the baker]')).errors, /not one whole word in brackets/));
  assert.ok(has(runB(a(), t.replace('[Tomas]', 'To[mas]')).errors, /must hold one whole word/));
  assert.ok(has(runB(a(), t.replace('1001002', 'x1001002')).errors, /a line is the verse id/));
  assert.ok(has(runB(a(), `${t}1001001 Mira\n`).errors, /verse appears twice/));
});

test('blanks: verses inside the passage or connected, none marked in a noBlank verse', () => {
  const t = blankText('a');
  assert.ok(has(runB(a(), `${t}1001007 [Tomas] lit the second lantern at the bridge\n`).errors, /blanks 1:7: is neither in the passage nor connected/));
  const d = a(); d.connected = [{ range: [1001007, 1001007], about: 'elsewhere' }];
  assert.equal(has(runB(d, `${t}1001007 [Tomas] lit the second lantern at the bridge\n`).errors, /blanks 1:7/), false);
  const n = a(); n.noBlank = [[1001002, 1001002]];
  assert.ok(has(runB(n, t).errors, /blanks 1:2: has marks in a noBlank verse/));
});

test('blanks: warnings for thin marks (8+ words under 3, a long key verse under 5; none for a required overview)', () => {
  const t = blankText('a');
  const tb = blankText('b');
  assert.ok(has(runB(b(), tb.replace('[Perrin] sang while the [lanterns] burned on [Gull+] Hill', 'Perrin sang while the [lanterns] burned on Gull Hill'), 'b').warnings, /blanks 1:8: verse of 9 words has 1 marks; 3 or more are wanted/));
  assert.ok(has(runB(a(), t.replace(/\[(sailor|boat|tide)\]/g, '$1')).warnings, /blanks 1:5: key verse of 20 words has 2 marks; 5 or more are wanted/));
  // an overview that is required is not held to the per-verse number
  const req = checkSection(a(), { ...withText, fileName: 'fixture.a.json', meta: { ...meta('a'), required: true }, blanks: t.replace('[Tomas] the baker [carried] bread to the [bridge]', '[Tomas] the baker carried bread to the bridge') });
  assert.equal(has(req.warnings, /blanks 1:2/), false);
});

// ---- slips -------------------------------------------------------------------------------------------------------
test('slips: word for word, 6 to 12 slips of 1 to 6 words, none ends in a small word', () => {
  const at = (d, text) => { d.slips[1001005] = text; return run(d); };
  assert.ok(has(at(a(), 'Ola the sailor | tied the boat | at Tarn Harbor | and waited there | while the tide rose | under the bridge').errors, /is not the KJV word for word \(at word 20: "bridge" for "bridge"|is not the KJV word for word/));
  assert.ok(has(at(a(), 'Ola the sailor tied the boat | at Tarn Harbor | and waited there').errors, /3 slips; 6 to 12 are wanted/));
  assert.ok(has(at(a(), 'Ola the sailor | tied the boat | at Tarn Harbor and | waited there | while the tide rose | under the bridge lights').errors, /ends in "and"/));
  assert.ok(has(at(a(), 'Ola the sailor | tied the boat | at Tarn | Harbor | and waited there | while the tide rose under | the bridge lights').errors, /ends in "under"/));
  assert.ok(has(at(a(), 'Ola the sailor tied the boat at | Tarn Harbor | and waited there | while the tide | rose under the | bridge lights').errors, /a slip of 7 words|ends in "at"/));
  // 1 word or 6 words: allowed, but a warning
  const w = at(a(), 'Ola | the sailor | tied the boat | at Tarn Harbor | and waited there | while the tide rose | under the bridge lights');
  assert.deepEqual(w.errors, []);
  assert.ok(has(w.warnings, /a slip of 1 word \("Ola"\); 2 to 5 read best/));
  const d = a(); d.slips[1001012] = 'x';
  assert.ok(has(run(d).errors, /slips 1:12: is neither in the passage nor connected/));
  assert.ok(has(runB(a(), blankText('a')).warnings.concat(run(Object.assign(a(), { slips: {} })).warnings), /key verse of 20 words has no hand-made slips/));
});

// ---- topics ------------------------------------------------------------------------------------------------------
test('topics: keys, text, verses, and enough other verses for wrong choices', () => {
  const t = (d, i) => d.topics[i];
  let d = a(); d.topics = [];
  assert.deepEqual(run(d).errors, []);
  assert.ok(!has(run(d).warnings, /topic/));
  d = a(); t(d, 1).key = 't01';
  assert.ok(has(run(d).errors, /topic t01: key must look like t01 and be used once/));
  d = a(); t(d, 0).key = 'topic-1';
  assert.ok(has(run(d).errors, /key must look like t01/));
  d = a(); t(d, 0).text = 'x'.repeat(81);
  assert.ok(has(run(d).errors, /text is 81 characters; the limit is 80/));
  d = a(); t(d, 1).text = 'Mira begins her work again';
  assert.ok(has(run(d).errors, /topic t02: reads like t01/));
  d = a(); t(d, 0).verses = [];
  assert.ok(has(run(d).errors, /"verses" needs 1 or more verses/));
  d = a(); t(d, 0).verses = [1001009];
  assert.ok(has(run(d).errors, /1:9 in "verses" lies outside the passage/));
  d = a(); t(d, 0).also = [1001001];
  assert.ok(has(run(d).errors, /1:1 is in both "verses" and "also"/));
  d = a(); d.noBlank = [[1001001, 1001001]];
  assert.ok(has(run(d).errors, /topic t01: 1:1 is a noBlank verse/));
});

test('topics: a reason for each answer verse, and wrong choices that are named', () => {
  const t = (d, i) => d.topics[i];
  let d = a(); delete t(d, 0).why;
  assert.ok(has(run(d).errors, /topic t01: 1:1 has no reason in "why"/));
  d = a(); t(d, 0).why = { 1001001: 'One.', 1001002: 'Two.' };
  assert.ok(has(run(d).errors, /"why" has a reason for 1:2, which is not in "verses"/));
  d = a(); t(d, 0).why = { 1001001: 'Genesis 1:12 says it again.' };
  assert.deepEqual(run(d).errors, []);
  d = a(); t(d, 0).why = { 1001001: 'Genesis 99:1 and 3:4 say it again.' };
  assert.ok(has(run(d).errors, /names Genesis 99:1, which does not exist/));
  assert.ok(has(run(d).errors, /names 3:4, which does not exist/));
  d = a(); delete t(d, 0).wrong;
  assert.ok(has(run(d).errors, /topic t01: "wrong" must be a list of verse ids/));
  d = a(); t(d, 0).wrong = t(d, 0).wrong.slice(0, 3);
  assert.ok(has(run(d).errors, /"wrong" needs 4 or more verses/));
  d = a(); t(d, 0).wrong[0] = 1001001;
  assert.ok(has(run(d).errors, /1:1 is a wrong choice and also in "verses" or "also"/));
});

test('topics: a topic that every eligible verse gives away is refused, one that does so alone is a warning', () => {
  const asked = (d, verses, also) => Object.assign(d.topics[0], { text: 'The keeper fills oil jars', verses, also, why: Object.fromEntries(verses.map((v) => [v, 'It bears on it.'])), wrong: d.topics[0].wrong.filter((v) => !verses.includes(v) && !also.includes(v)) });
  let d = a(); asked(d, [1001001], []);
  assert.ok(has(run(d).errors, /every verse that may be the answer shares two or more words with the topic/));
  d = a(); asked(d, [1001001, 1001004], []); // 1:4 does not give it away: asking with it is fine, 1:1 is a warning
  assert.deepEqual(run(d).errors, []);
  assert.ok(has(run(d).warnings, /topic t01: 1:1 shares two or more words with the topic/));
  d = a(); asked(d, [1001004], [1001001]);
  assert.deepEqual(run(d).errors, []);
});

test('blanks: letters of other versions\' words are kept with the mark, by lining the texts up on the words they share', () => {
  const line = parseBlanks('1001028 Be [fruitful], and [multiply], and [replenish] the [earth].').lines[0];
  assert.deepEqual(markRows(line, ['Be fruitful and multiply, and fill the earth.']), [[1, 'fruitful', 2], [3, 'multiply', 2], [5, 'replenish', 2, 'f'], [7, 'earth', 2]]);
  assert.deepEqual(markRows(line, []).map((r) => r.length), [3, 3, 3, 3]);
  // Letters named by hand are kept away from every gap, except where a marked word begins with one.
  assert.deepEqual(markRows(parseBlanks('1001002 The [deep] was [dark]. ~bd').lines[0]), [[1, 'deep', 2, 'b'], [3, 'dark', 2, 'b']]);
});

test('slips: an empty text keeps a verse from being cut', () => {
  assert.deepEqual(parseSlips('').cuts, []);
});

// ---- classifications, near lines, answers on the screen ----------------------------------------------------------
const sortOf = () => ({
  key: 'c01', step: a().steps[0].key, ask: 'Who does this?', bins: ['One', 'Two'].map((title, i) => ({
    key: `b${i + 1}`, title, items: ['lamp', 'bread', 'rope', 'ladder'].map((w, k) => ({ key: String(i * 4 + k + 1), text: `${i ? 'Carries' : 'Mends'} the ${w}${i ? 's away' : ''}`, verses: [[1001001 + k, 1001001 + k]] })),
  })),
});
test('classifications: a whole one passes; keys, steps, verses, parts and doubles are checked', () => {
  const withSort = (edit = () => {}) => { const d = a(); d.sorts = [sortOf()]; edit(d.sorts[0], d); return run(d); };
  assert.deepEqual(withSort().errors, []);
  assert.ok(has(withSort((c) => { c.key = 'x1'; }).errors, /classification x1: key must look like c01/));
  assert.ok(has(withSort((c) => { c.step = 'nowhere'; }).errors, /step "nowhere" does not exist/));
  assert.ok(has(withSort((c) => { c.step = 'verses'; }).errors, /key verses step asks no classification/));
  assert.ok(has(withSort((c) => { c.bins[0].items = []; }).errors, /part b1 has no cards/));
  assert.ok(has(withSort((c) => { c.bins[1].items[0].key = '1'; }).errors, /card 1: key must look like 1 or a1 and be used once/));
  assert.ok(has(withSort((c) => { c.bins[1].items[0].text = c.bins[0].items[0].text; }).errors, /reads like card 1/));
  assert.ok(has(withSort((c) => { c.bins[0].items[0].verses = [[1001009, 1001009]]; }).errors, /neither in the passage nor connected/));
  assert.ok(has(withSort((c) => { delete c.bins[0].items[0].text; c.bins[0].items[0].verses = [[1001001, 1001002]]; }).errors, /a card without text needs one verse/));
  assert.ok(has(withSort((c) => { c.bins[0].title = 'Mends'; }).warnings, /gives itself away/));
});

test('two lines in order that tell nearly the same are a warning, not when one is left out of the order', () => {
  const near = (edit = () => {}) => { const d = a(); d.list.items[0].text = 'Mira promises oil for the lamps'; d.list.items[1].text = 'Tomas promises oil to the lamps'; edit(d.list.items); return run(d).warnings; };
  assert.ok(has(near(), /is near .*does each line name its own occasion/));
  assert.equal(has(near((l) => { l[1].unordered = true; }), /does each line name its own occasion/), false);
});

test('a written question whose answer stands in the verse shown is a warning', () => {
  const d = a(), q = d.questions.find((x) => x.kind === 'choice');
  q.show = [1001001, 1001001];
  q.right = versesOf('KJV', 1001001, 1001001)[0].text.split(/\s+/).slice(0, 5).join(' ');
  assert.ok(has(run(d).warnings, /the answer stands in the verse shown/));
});
