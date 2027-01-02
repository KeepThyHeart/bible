#!/usr/bin/env node
// Makes every section of a content folder in KJV, BSB and ASV over several seeds, with the compiled core
// (packages/core/dist: run `pnpm --filter @bible/core build` first), and checks what the makers produce.
// Not part of CI: it needs the content folder and the Bible modules.
//
//   node scripts/explore/check-all-sections.mjs <content folder> <bible dir> [--seeds 20] [--bible KJV,BSB,ASV] [--only genesis.flood] [--verbose]
//
// <content folder> holds sections/, catalogs/ and badges.json; <bible dir> holds bible_kjv.db, bible_bsb.db, bible_asv.db.
// It works the rules out again, not trusting the makers: one right choice, no duplicate or empty text; a topic's right verse is
// eligible and no other choice fits it; the furthest verse is further from the three than they are from each other; blanks and slips
// give back the official version's verse and every gap has its letter; no question of a removed kind; per step: size within STEP (least..most, +1 for the check step); per section run: no verse,
// answer or line asked more often than its cap. Prints a summary and exits 1 when anything failed.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SLIP_NO_END, markRows, parseBlanks, parseSlips } from './blanks.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const emit = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emit.call(process, w, ...a));
const { DatabaseSync } = require('node:sqlite');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const seeds = Number(opt('--seeds', 20)), versions = opt('--bible', 'KJV,BSB,ASV').toUpperCase().split(','), only = opt('--only', null), verbose = flag('--verbose');
const [content, bibleDir] = args.map((a) => resolve(a));
if (!content || !bibleDir) { console.error('usage: check-all-sections.mjs <content folder> <bible dir> [--seeds N] [--bible KJV,BSB,ASV] [--only badge.section] [--verbose]'); process.exit(2); }

const distIndex = join(here, '..', '..', 'packages', 'core', 'dist', 'Explore', 'make');
if (!existsSync(join(distIndex, 'preview.js'))) { console.error(`The compiled core is missing (${distIndex}/preview.js). Build it: pnpm --filter @bible/core build`); process.exit(2); }
const { makeSection } = require(join(distIndex, 'preview.js'));
const { STEP, STEP_MOST } = require(join(distIndex, 'recipes.js'));

const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const badges = json(join(content, 'badges.json')).badges;
const catalogs = new Map(badges.map((b) => [b.key, json(join(content, 'catalogs', `${b.key.replace(/^kth\./, '')}.json`))]));
const files = readdirSync(join(content, 'sections')).filter((f) => f.endsWith('.json')).sort().filter((f) => !only || f.startsWith(only));
const sections = files.map((f) => json(join(content, 'sections', f)));
const titles = Object.fromEntries(sections.map((s) => [s.section, s.title]));

function openBible(abbr) {
  const db = new DatabaseSync(join(bibleDir, `bible_${abbr.toLowerCase()}.db`), { readOnly: true });
  const many = db.prepare('SELECT verse_id AS id, text, formatting FROM bible_verse WHERE verse_id BETWEEN ? AND ? ORDER BY verse_id');
  const cache = new Map();
  return {
    abbr,
    range(a, z) {
      const k = `${a}-${z}`;
      if (!cache.has(k)) cache.set(k, many.all(a, z).map((r) => ({ id: r.id, text: r.text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(), ...(r.formatting ? { spans: JSON.parse(r.formatting).spans ?? [] } : {}) })));
      return cache.get(k);
    },
  };
}
const bibles = Object.fromEntries(versions.map((v) => [v, openBible(v)]));

// The official version of blanks and slips, and each section's marked words (blanks/<book>.<section>.txt).
const official = json(join(content, 'badges.json')).blankBibles?.en ?? 'KJV';
const officialBible = bibles[official] ?? openBible(official);
const others = Object.values(bibles).filter((b) => b.abbr !== official);
function blanksOf(section) {
  const file = join(content, 'blanks', `${section.badge.replace(/^kth\./, '')}.${section.section}.txt`);
  if (!existsSync(file)) return undefined;
  const verses = {}, slips = {};
  for (const l of parseBlanks(readFileSync(file, 'utf8')).lines) verses[l.id] = markRows(l, others.map((v) => v.range(l.id, l.id)[0]?.text ?? ''));
  for (const [id, text] of Object.entries(section.slips ?? {})) slips[id] = parseSlips(text).cuts;
  return { bible: official, verses, slips };
}
/** Place of a verse in its book, counted in verses. */
const places = new Map();
function placeOf(id) {
  const book = Math.floor(id / 1e6);
  if (!places.has(book)) places.set(book, new Map(officialBible.range(book * 1e6, book * 1e6 + 999999).map((v, i) => [v.id, i])));
  return places.get(book).get(id);
}
const textOf = (id) => officialBible.range(id, id)[0]?.text ?? '';
const REMOVED = new Set(['next', 'tells', 'which_verse', 'after', 'before', 'first', 'last', 'pieces', 'name', 'odd']);

// The counts table of design-content.md section 7 ("All" per section), when the design file is next to the content.
const table = new Map();
const design = join(content, 'design-content.md');
if (existsSync(design)) {
  let book = '';
  for (const line of readFileSync(design, 'utf8').split('\n')) {
    const h = /^\*\*(Genesis|Ecclesiastes|Amos|Philippians)\*\*$/.exec(line);
    if (h) book = h[1].toLowerCase();
    const m = /^\| ([\w-]+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/.exec(line);
    if (book && m) table.set(`${book}.${m[1]}`, { steps: +m[3], all: +m[10] });
  }
}

const fold = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const failures = [], warnings = [], written = new Set();
const fail = (where, msg) => { failures.push(`${where}: ${msg}`); };
const warn = (where, msg) => { warnings.push(`${where}: ${msg}`); };

function checkQuestion(where, q, section) {
  const p = q.play;
  if (!p) return;
  const [kind, key] = p.id.split('.');
  if (REMOVED.has(kind)) fail(where, `${p.id} is of a removed kind`);
  if (kind === 'topic') {
    const t = section.topics.find((x) => x.key === key), right = q.verses[0];
    if (!t?.verses.includes(right)) fail(where, `${p.id} the right verse is not eligible`);
    if (p.choiceRefs?.length !== 4) fail(where, `${p.id} has no four references`);
    const bad = section.topics.find((x) => x.key === key).verses.concat(t.also ?? []).filter((id) => id !== right)
      .filter((id) => p.choices.some((c) => fold(c) === fold(bibles[where.split(' ')[1]].range(id, id)[0]?.text ?? '-')));
    if (bad.length) fail(where, `${p.id} offers ${bad.join(', ')}, which fits the topic too`);
    const offered = new Set((t.wrong ?? []).map((id) => fold(bibles[where.split(' ')[1]].range(id, id)[0]?.text ?? '-')));
    if (t.wrong && p.choices.some((c, i) => i !== p.correct && !offered.has(fold(c)))) fail(where, `${p.id} offers a verse that is not among the topic's wrong choices`);
    if (!p.why) fail(where, `${p.id} has no reason`);
  }
  if (kind === 'furthest') {
    const ids = key.split('-').map(Number), odd = placeOf(ids.pop()), three = ids.map(placeOf);
    const spread = Math.max(...three) - Math.min(...three), away = Math.min(...three.map((x) => Math.abs(x - odd)));
    if (!(away > spread && away >= 5)) fail(where, `${p.id} the odd verse is ${away} away, the three are ${spread} apart`);
  }
  if (kind === 'verse_order') {
    const ids = key.split('-').map(Number);
    if (ids.some((x, i) => i && x <= ids[i - 1])) fail(where, `${p.id} is not in the order of the Bible`);
  }
  if (kind === 'order') {
    const lines = key.split('-').map((k) => section.list.items.find((e) => e.key === k));
    const single = lines.every((e) => e && e.verses[0] === e.verses[1]), cards = p.kind === 'verse_order';
    const resting = (id) => [...(section.noOrder ?? []), ...(section.noBlank ?? [])].some(([a, z]) => id >= a && id <= z);
    if (cards && (!single || lines.some((e) => resting(e.verses[0])))) fail(where, `${p.id} shows verses for lines that should be words`);
    if (cards && lines.some((e, i) => i && e.verses[0] <= lines[i - 1].verses[0])) fail(where, `${p.id} is not in the order of the Bible`);
    // Left over: verses too much alike, or kept out of ordering.
    if (!cards && single) written.add(`${section.badge.slice(4)}.${section.section} ${key}`);
  }
  if (p.form === 'slips') {
    if (fold(p.slips.join(' ')) !== fold(textOf(Number(key)))) fail(where, `${p.id} slips do not make the verse`);
    if (p.slips.some((x) => x.includes(' ')) && p.slips.slice(0, -1).some((x) => !/[,;:.?!)]$/.test(x) && SLIP_NO_END.has(fold(x).split(' ').at(-1)))) fail(where, `${p.id} a slip ends in a small word: ${p.slips.join(' | ')}`);
    if (!p.ref.endsWith(official)) fail(where, `${p.id} is labelled ${p.ref}`);
  }
  if (kind === 'blanks' && (p.help === 'tap' || p.help === 'more')) {
    const first = (w) => fold(w).charAt(0), letters = p.letters.map((l) => fold(l));
    const whole = p.tokens.map((t) => ('blank' in t ? p.blanks[t.blank] : t.text)).join('');
    if (fold(whole) !== fold(textOf(Number(key)))) fail(where, `${p.id} is not the text of ${official}`);
    if (!p.ref?.endsWith(official)) fail(where, `${p.id} is labelled ${p.ref}`);
    if (p.blanks.some((b) => !letters.includes(first(b)))) fail(where, `${p.id} a gap has no letter`);
    if (new Set(letters).size !== letters.length) fail(where, `${p.id} has a letter twice`);
    const extra = letters.length - new Set(p.blanks.map(first)).size;
    if (extra < 1 || extra > (letters.length <= 4 ? 3 : 2)) fail(where, `${p.id} has ${extra} extra letters`);
    if (section.noBlank?.some(([a, z]) => Number(key) >= a && Number(key) <= z)) fail(where, `${p.id} is a verse not to be asked`);
  }
  const text = (t) => typeof t === 'string' && t.trim().length > 0;
  if (p.form === 'sort') {
    if (p.bins.length < 2 || p.bins.length > 4) fail(where, `${p.id} has ${p.bins.length} parts`);
    if (p.items.length < 4 || p.items.length !== p.of.length) fail(where, `${p.id} has ${p.items.length} cards`);
    if (p.bins.some((_, i) => !p.of.includes(i)) || p.of.some((i) => !p.bins[i])) fail(where, `${p.id} a part has no card, or a card no part`);
    if (new Set(p.items.map(fold)).size !== p.items.length || p.items.some((x) => !text(x))) fail(where, `${p.id} has an empty card or the same twice`);
    if (key === 'verses') p.id.split('.')[2].split('-').forEach((id) => {
      const owner = section.list.groups.find((g) => { const own = section.list.items.filter((e) => g.items.includes(e.key)); return +id >= Math.min(...own.map((e) => e.verses[0])) && +id <= Math.max(...own.map((e) => e.verses[1])); });
      if (!owner || !p.bins.includes(owner.title)) fail(where, `${p.id} verse ${id} lies in no part shown`);
    });
  }
  if (!text(p.ask) && !p.prompt) fail(where, `${p.id} has no ask`);
  if (p.form === 'choice') {
    if (p.choices.length < 4) fail(where, `${p.id} has ${p.choices.length} choices`);
    if (!(p.correct >= 0 && p.correct < p.choices.length)) fail(where, `${p.id} has no right choice`);
    if (p.choices.some((c) => !text(c))) fail(where, `${p.id} has an empty choice`);
    if (new Set(p.choices.map(fold)).size !== p.choices.length) fail(where, `${p.id} has duplicate choices: ${p.choices.join(' | ')}`);
    if (p.passage && !p.passage.map((r) => r.t).join('').trim()) fail(where, `${p.id} has empty passage`);
    if (p.choicesRich && p.choicesRich.length !== p.choices.length) fail(where, `${p.id} rich choices out of step`);
    if (p.passage && /\bLord\b/.test(p.passage.filter((r) => r.s !== 'divine_name').map((r) => r.t).join('')) && q.divineWords) fail(where, `${p.id} shows the divine name as plain Lord`);
  } else if (p.form === 'sequence') {
    if (p.items.length < 3) fail(where, `${p.id} has ${p.items.length} items`);
    if (p.items.some((c) => !text(c))) fail(where, `${p.id} has an empty item`);
    if (new Set(p.items.map(fold)).size !== p.items.length) fail(where, `${p.id} has duplicate items`);
  } else if (p.form === 'blanks') {
    if (p.blanks.length < 2) fail(where, `${p.id} has ${p.blanks.length} blanks`);
    if (p.blanks.some((c) => !text(c))) fail(where, `${p.id} has an empty blank`);
    if (!p.tokens.some((t) => 'text' in t && t.text.trim())) fail(where, `${p.id} shows no text`);
    if (p.help === 'bank' && !p.blanks.every((b) => p.bank.includes(b))) fail(where, `${p.id} bank lacks an answer`);
    if (p.help === 'bank' && new Set(p.bank.map(fold)).size !== p.bank.length) fail(where, `${p.id} bank has duplicates`);
  } else if (p.form === 'odd') {
    if (p.options.length !== 4 || new Set(p.options.map((o) => fold(o.text))).size !== 4) fail(where, `${p.id} odd options are not four different verses`);
  }
}

const perVersion = {}, perSection = new Map(), makerTotals = {};
let runs = 0;
const t0 = Date.now();
for (const section of sections) {
  const badge = badges.find((b) => b.key === section.badge), catalog = catalogs.get(section.badge);
  const nVerses = section.passages.reduce((n, [a, z]) => n + (z - a + 1), 0); // upper bound; the caps use the real count below
  const blanks = blanksOf(section);
  for (const abbr of versions) {
    for (let seed = 1; seed <= seeds; seed++) {
      const where = `${section.badge.replace('kth.', '')}.${section.section} ${abbr} seed ${seed}`;
      let res;
      try { res = makeSection({ section, badge, catalog, bible: bibles[abbr], seed, sectionTitles: titles, ...(blanks ? { blanks, fillBible: officialBible } : {}) }); } catch (e) { fail(where, `threw ${e.stack?.split('\n').slice(0, 3).join(' / ')}`); continue; }
      runs++;
      const shown = new Map(), answers = new Map(), filled = new Map(), all = new Set();
      let total = 0, made = 0;
      const verseCount = res.env.section.ranges.reduce((n, r) => n + bibles[abbr].range(r.start, r.end).length, 0) || nVerses;
      const maxShown = Math.max(3, Math.ceil(110 / Math.max(1, verseCount))), maxAnswer = verseCount < 25 ? 3 : 2;
      for (const { step, questions } of res.steps) {
        let size = 0;
        const stepShown = new Map(), stepAns = new Set();
        for (const q of questions) {
          const n = q.count ?? 1;
          size += n;
          if (q.maker === 'review' || q.maker === 'written') continue;
          made++;
          makerTotals[q.maker] = (makerTotals[q.maker] ?? 0) + 1;
          checkQuestion(where, q, section);
          const [m, a, b] = q.id.split('.');
          // A section never asks the same again: no question twice, and a verse is filled in once outside Key verses and Review.
          if (all.has(q.id)) fail(where, `${q.id} is asked twice`);
          all.add(q.id);
          if (m === 'blanks' && step.stage !== 'verses' && step.stage !== 'check') { filled.set(a, (filled.get(a) ?? 0) + 1); if (filled.get(a) > 1) fail(where, `verse ${a} is filled in ${filled.get(a)} times before the key verses`); }
          // Key verses are asked once per kind of help in the two `verses` steps: the caps of the other steps do not apply to them.
          if (step.stage !== 'verses' && ['blanks', 'number', 'place', 'topic', 'who_said'].includes(m)) {
            const v = q.verses[0];
            shown.set(v, (shown.get(v) ?? 0) + 1); stepShown.set(v, (stepShown.get(v) ?? 0) + 1);
          }
          if (m === 'number') { answers.set(b, (answers.get(b) ?? 0) + 1); if (stepAns.has(b)) fail(where, `${q.id} answer twice in step ${step.key}`); stepAns.add(b); }
        }
        total += size;
        const max = step.recipe === 'whole' ? 13 : STEP_MOST[step.stage];
        const least = step.stage === 'check' ? 2 : STEP.least; // the Review's missed questions come on top
        if (size < least || size > max) fail(where, `step ${step.key} has ${size} questions (${least}-${max})`);
        for (const [v, k] of stepShown) if (k > 3) fail(where, `verse ${v} shown ${k} times in step ${step.key}`);
      }
      for (const [v, k] of shown) if (k > maxShown) fail(where, `verse ${v} shown ${k} times (cap ${maxShown})`);
      for (const [k, n] of answers) if (n > Math.max(maxAnswer, 2)) fail(where, `answer ${k} asked ${n} times (cap ${maxAnswer})`);
      const key = `${section.badge.replace('kth.', '')}.${section.section}`;
      const rec = perSection.get(key) ?? { steps: res.steps.length, runs: 0, total: 0, made: 0, written: 0 };
      rec.runs++; rec.total += total; rec.made += made; rec.written += (section.questions ?? []).filter((q) => !q.spare).length;
      perSection.set(key, rec);
      perVersion[abbr] = perVersion[abbr] ?? { runs: 0, total: 0 };
      perVersion[abbr].runs++; perVersion[abbr].total += total;
    }
  }
}

console.log(`\n${runs} section runs (${sections.length} sections x ${versions.join('/')} x ${seeds} seeds) in ${Math.round((Date.now() - t0) / 1000)} s\n`);
console.log('section'.padEnd(30), 'steps', 'made', 'written', 'avg all', ' table all');
for (const [key, r] of perSection) {
  const ref = table.get(key);
  console.log(key.padEnd(30), String(r.steps).padStart(5), String(Math.round(r.made / r.runs)).padStart(4), String(Math.round(r.written / r.runs)).padStart(7), String(Math.round(r.total / r.runs)).padStart(7), ref ? String(ref.all).padStart(10) : '');
}
console.log('\nper version (average questions per section run):', Object.entries(perVersion).map(([v, r]) => `${v} ${(r.total / r.runs).toFixed(1)}`).join(', '));
console.log('questions by maker (all runs):', Object.entries(makerTotals).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
const groups = (list) => { const m = new Map(); for (const l of list) { const k = l.replace(/^[^:]+ (KJV|BSB|ASV) seed \d+: /, '').replace(/\d+/g, '#'); m.set(k, (m.get(k) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
if (warnings.length) { console.log(`\n${warnings.length} warnings (thin steps):`); for (const l of (verbose ? warnings : warnings.slice(0, 12))) console.log(`  ${l}`); }
if (written.size) console.log(`${written.size} ordering questions of one-verse lines are asked in written words (verses alike, or kept out of ordering)${verbose ? `:\n  ${[...written].join('\n  ')}` : ''}`);
if (failures.length) {
  console.log(`\n${failures.length} FAILURES`);
  for (const [k, n] of groups(failures).slice(0, 15)) console.log(`  ${n} x ${k}`);
  console.log('first ones:'); for (const l of failures.slice(0, verbose ? 200 : 15)) console.log(`  ${l}`);
  process.exit(1);
}
console.log('\nOK: no failures');
