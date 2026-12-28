// node --test scripts/explore/section-checks.test.mjs
// The section rules with an injected Bible text provider. Invented wording only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSection, DEFAULT_LIMITS } from './section-checks.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'synthetic');
const load = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const LIMITS = load('limits.json');
const a = () => load('sections/fixture.a.json');

// Genesis 1:1-12 in two invented "versions": enough words for blanks, and a spoken verse for quotes.
const TEXT = {
  KJV: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [1001001 + i, `Verse ${i + 1} the keeper walked along the winding river path slowly`])),
  BSB: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [1001001 + i, `Verse ${i + 1} a keeper strolled beside the winding river path quietly`])),
};
TEXT.KJV[1001003] = 'Bring the oil jars here now';
TEXT.BSB[1001003] = 'Bring the jars of oil here at once';
const versesOf = (abbr, from, to) => Object.entries(TEXT[abbr] ?? {}).filter(([id]) => +id >= from && +id <= to).map(([id, text]) => ({ id: +id, text }));
const withText = { versesOf, bibles: ['KJV', 'BSB'], limits: LIMITS };

test('the synthetic section passes with its limits, with and without Bible text', () => {
  for (const o of [{ limits: LIMITS }, withText]) {
    const r = checkSection(a(), { ...o, fileName: 'fixture.a.json' });
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.warnings.filter((w) => !/^coverage/.test(w)), []);
  }
});

test('without a text provider the rules that need verse text are skipped, with one note', () => {
  const r = checkSection(a(), { limits: LIMITS });
  assert.equal(r.stats.textChecked, false);
  assert.equal(r.lines.filter((l) => /no Bible text was given/.test(l)).length, 1);
  assert.match(r.lines[0], /\? verses/);
  // A verse that does not exist is found only with text.
  const d = a();
  d.questions[0].verses = [[1001013, 1001013]];
  assert.equal(checkSection(d, { limits: LIMITS }).errors.some((e) => /does not exist/.test(e)), false);
  assert.match(checkSection(d, withText).errors.join('\n'), /1\.1:13 does not exist in the KJV/);
});

test('with text: stats count verses and the provider is asked for each version', () => {
  const asked = new Set();
  const r = checkSection(a(), { ...withText, versesOf: (abbr, x, y) => { asked.add(abbr); return versesOf(abbr, x, y); } });
  assert.deepEqual([...asked].sort(), ['BSB', 'KJV']);
  assert.equal(r.stats.verseCount, 6);
  assert.match(r.lines[0], /, 6 verses$/);
});

test('quotes: whole verses must be spoken words alone; other quotes must be word for word and not name the speaker', () => {
  const d = a();
  d.people = { mira: 'Mira' };
  d.quotes = [{ key: 'bring', verse: 1001003, speaker: 'mira', whole: true }];
  assert.deepEqual(checkSection(d, withText).errors, []);
  d.quotes = [{ key: 'bring', verse: 1001002, speaker: 'mira', whole: true }, { key: 'x', verse: 1001003, speaker: 'mira', text: { KJV: 'Bring the jars here', BSB: 'Bring Mira the jars' } }];
  TEXT.KJV[1001002] = 'And she said, take it';
  const errors = checkSection(d, withText).errors.join('\n');
  assert.match(errors, /quote bring: KJV verse is not spoken words alone/);
  assert.match(errors, /quote x: KJV text is not word for word in the verse/);
  delete TEXT.KJV[1001002];
  TEXT.KJV[1001002] = 'Verse 2 the keeper walked along the winding river path slowly';
});

test('blanks need enough usable verses (text) and whole verses of 25 words or fewer', () => {
  const d = a();
  d.noBlank = [[1001001, 1001004]];
  d.steps[0].fill[0].count = 3;
  assert.match(checkSection(d, withText).errors.join('\n'), /step lantern-path: 3 blanks \(bank\) but only 0 usable verses/);
});

test('limits override: the default step size is 10 to 15, the fixture limits allow 6', () => {
  assert.deepEqual(DEFAULT_LIMITS.STEP_Q, [10, 15]);
  const strict = checkSection(a(), {});
  assert.match(strict.errors.join('\n'), /step lantern-path: 6 questions; 10 to 15 are wanted/);
  assert.deepEqual(checkSection(a(), { limits: LIMITS }).errors, []);
  assert.match(checkSection(a(), { limits: { ...LIMITS, MAX: { ask: 10 } } }).errors.join('\n'), /ask is \d+ characters; the limit is 10/);
});

test('the file name must match badge and section when given', () => {
  assert.match(checkSection(a(), { limits: LIMITS, fileName: 'x.json' }).errors.join('\n'), /file name should be fixture\.a\.json/);
  assert.deepEqual(checkSection(a(), { limits: LIMITS }).errors, []);
});

test('the same messages the standalone checker gives for the usual mistakes', () => {
  const d = a();
  d.questions[0].why = 'x';
  d.questions[1].say = 'Mira lit them at 6:12.';
  d.questions[2].items.reverse();
  d.steps[0].stage = 'check';
  const errors = checkSection(d, { limits: LIMITS }).errors.join('\n');
  assert.match(errors, /question q001: why is empty/);
  assert.match(errors, /question q002: say gives a chapter and verse/);
  assert.match(errors, /question q003: items "Lights the first lantern" and "Trims every wick" are not in the order of the text/);
  assert.match(errors, /steps: exactly one check step, the last one/);
});

test('not an object', () => {
  assert.deepEqual(checkSection(null).errors, ['file: not a JSON object']);
});
