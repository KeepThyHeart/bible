#!/usr/bin/env node
// Makes every section of a content folder in KJV, BSB and ASV over several seeds, with the compiled core
// (packages/core/dist: run `pnpm --filter @bible/core build` first), and checks what the makers produce.
// Not part of CI: it needs the content folder and the Bible modules.
//
//   node scripts/explore/check-all-sections.mjs <content folder> <bible dir> [--seeds 20] [--bible KJV,BSB,ASV] [--only genesis.flood] [--verbose]
//
// <content folder> holds sections/, catalogs/ and badges.json; <bible dir> holds bible_kjv.db, bible_bsb.db, bible_asv.db.
// Asserts per question: exactly one right choice, no duplicate or empty choices, no empty text, 3+ items to put in order,
// answers inside the bank; per step: size within STEP (least..most, +1 for the check step); per section run: no verse,
// answer or line asked more often than its cap. Prints a summary and exits 1 when anything failed.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const { STEP } = require(join(distIndex, 'recipes.js'));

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
const failures = [], warnings = [];
const fail = (where, msg) => { failures.push(`${where}: ${msg}`); };
const warn = (where, msg) => { warnings.push(`${where}: ${msg}`); };

function checkQuestion(where, q) {
  const p = q.play;
  if (!p) return;
  const text = (t) => typeof t === 'string' && t.trim().length > 0;
  if (!text(p.ask) && p.form !== 'blanks') fail(where, `${p.id} has no ask`);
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
  for (const abbr of versions) {
    for (let seed = 1; seed <= seeds; seed++) {
      const where = `${section.badge.replace('kth.', '')}.${section.section} ${abbr} seed ${seed}`;
      let res;
      try { res = makeSection({ section, badge, catalog, bible: bibles[abbr], seed, sectionTitles: titles }); } catch (e) { fail(where, `threw ${e.stack?.split('\n').slice(0, 3).join(' / ')}`); continue; }
      runs++;
      const shown = new Map(), answers = new Map(), lines = new Map();
      let total = 0, made = 0;
      const verseCount = res.env.section.ranges.reduce((n, r) => n + bibles[abbr].range(r.start, r.end).length, 0) || nVerses;
      const maxShown = Math.max(3, Math.ceil(110 / Math.max(1, verseCount))), maxAnswer = verseCount < 25 ? 3 : 2;
      const maxLine = Math.max(4, Math.ceil(36 / Math.max(1, section.list?.items?.length ?? 1)));
      for (const { step, questions } of res.steps) {
        let size = 0;
        const stepShown = new Map(), stepAns = new Set(), stepLines = new Set();
        for (const q of questions) {
          const n = q.count ?? 1;
          size += n;
          if (q.maker === 'review' || q.maker === 'written') continue;
          made++;
          makerTotals[q.maker] = (makerTotals[q.maker] ?? 0) + 1;
          checkQuestion(where, q);
          const [m, a, b] = q.id.split('.');
          // Key verses are asked once per kind of help in the two `verses` steps: the caps of the other steps do not apply to them.
          if (step.stage !== 'verses' && ['blanks', 'name', 'number', 'pieces', 'place', 'tells', 'which_verse', 'who_said', 'next'].includes(m)) {
            const v = q.verses[0];
            shown.set(v, (shown.get(v) ?? 0) + 1); stepShown.set(v, (stepShown.get(v) ?? 0) + 1);
          }
          if (m === 'name') { answers.set(b, (answers.get(b) ?? 0) + 1); if (stepAns.has(b)) fail(where, `${q.id} answer twice in step ${step.key}`); stepAns.add(b); }
          if (m === 'number') { answers.set(b, (answers.get(b) ?? 0) + 1); if (stepAns.has(b)) fail(where, `${q.id} answer twice in step ${step.key}`); stepAns.add(b); }
          if (['tells', 'which_verse', 'after', 'before', 'first', 'last'].includes(m) && a) {
            lines.set(a, (lines.get(a) ?? 0) + 1);
            if (stepLines.has(a)) fail(where, `${q.id} line twice in step ${step.key}`); stepLines.add(a);
          }
        }
        total += size;
        const max = STEP.most + (step.stage === 'check' ? 1 : 0);
        if (size < STEP.least || size > max) (size < 6 || size > max ? fail : warn)(where, `step ${step.key} has ${size} questions (${STEP.least}-${max})`);
        for (const [v, k] of stepShown) if (k > 2) fail(where, `verse ${v} shown ${k} times in step ${step.key}`);
      }
      for (const [v, k] of shown) if (k > maxShown) fail(where, `verse ${v} shown ${k} times (cap ${maxShown})`);
      for (const [k, n] of answers) if (n > Math.max(maxAnswer, 2)) fail(where, `answer ${k} asked ${n} times (cap ${maxAnswer})`);
      for (const [k, n] of lines) if (n > maxLine) fail(where, `line ${k} asked ${n} times (cap ${maxLine})`);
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
if (failures.length) {
  console.log(`\n${failures.length} FAILURES`);
  for (const [k, n] of groups(failures).slice(0, 15)) console.log(`  ${n} x ${k}`);
  console.log('first ones:'); for (const l of failures.slice(0, verbose ? 200 : 15)) console.log(`  ${l}`);
  process.exit(1);
}
console.log('\nOK: no failures');
