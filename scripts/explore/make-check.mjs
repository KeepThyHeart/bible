// The builder rule that needs the question makers (design-content.md section 6): "every section is made in KJV, BSB
// and ASV with two seeds. A step that yields under 6 questions, or a question with fewer than four different
// choices, refuses the module."
//
// The makers live in the app's core package (packages/core/src/Explore/make). This adapter loads them from the
// compiled core when they are there and says "skipped" when they are not, so the builder works before and after.
//
//   loadMakers({ path? })  -> Promise<{ available: true, makeSection, source } | { available: false, reason }>
//   checkMade({ makers, section, badge, catalog, versesOf, bibles, seeds?, blanks? })
//                          -> { errors, warnings, lines, stats: { perVersion: { KJV: { questions, seconds, perStep } } } }
//
// Contract with the makers module: it exports `makeSection(ctx)` like round2/lib/makers.mjs does, where
//   ctx = { section, badge, catalog, bible: { abbr, text(id), range(a, z) -> [{ id, text }] }, seed, blanks?, fillBible? }
// `bible` is the version the reader has open. `blanks` = { bible: 'KJV', verses: { [verseId]: [[at, word, weight], ...] },
// slips: { [verseId]: [word index, ...] } } is the section's blanks file and `fillBible` the official version it is in
// (same shape as `bible`); both are absent when the section has no blanks file. The result is `{ steps: [{ step, questions, seconds }] }`; each question has `maker`, `source`, `verses`, an
// optional `count` (a "review" entry stands for that many questions made elsewhere) and, when it is a choice,
// `choices`. Set EXPLORE_MAKERS (or pass `path`) to load another module, such as the reference makers in the
// content folder's round2/lib/makers.mjs.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CANDIDATES = [
  join(repoRoot, 'packages', 'core', 'dist', 'Explore', 'make', 'preview.js'),
  join(repoRoot, 'packages', 'core', 'dist', 'Explore', 'make', 'index.js'),
];

export async function loadMakers(options = {}) {
  const explicit = options.path ?? process.env.EXPLORE_MAKERS;
  const paths = explicit ? [resolve(explicit)] : CANDIDATES;
  for (const p of paths) {
    if (!existsSync(p)) continue;
    try {
      const mod = await import(pathToFileURL(p).href);
      if (typeof mod.makeSection === 'function') return { available: true, makeSection: mod.makeSection, source: p };
    } catch (e) {
      if (explicit) return { available: false, reason: `skipped: makers at ${p} did not load (${e.message})` };
    }
  }
  return { available: false, reason: explicit ? `skipped: no makers at ${paths[0]}` : 'skipped: makers not built (no makeSection in packages/core/dist/Explore/make)' };
}

/** Question makers that no longer exist; a question of one of these is an error. */
export const REMOVED_MAKERS = new Set(['next', 'tells', 'which_verse', 'after', 'before', 'first', 'last', 'pieces', 'name', 'odd']);

const clean = (t) => String(t).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const ref = (id) => `${Math.floor(id / 1000) % 1000}:${id % 1000}`;

/** The Bible the makers read, from a `versesOf(abbr, start, end)` provider. */
function bibleOf(abbr, versesOf) {
  const cache = new Map();
  return {
    abbr,
    text(id) { if (!cache.has(id)) cache.set(id, versesOf(abbr, id, id)[0]?.text); const t = cache.get(id); return t === undefined ? undefined : clean(t); },
    range(a, z) { return versesOf(abbr, a, z).map((v) => ({ id: v.id, text: clean(v.text) })); },
  };
}

export function checkMade({ makers, section, badge, catalog, versesOf, bibles, seeds = 2, blanks }) {
  const errors = [], warnings = [], lines = [];
  const perVersion = {};
  const where = (v, seed, step) => `${v} seed ${seed} ${step}`;
  const err = (w, m) => errors.push(`${w}: ${m}`), warn = (w, m) => warnings.push(`${w}: ${m}`);
  if (!makers?.available) return { errors, warnings, lines: [], skipped: makers?.reason ?? 'skipped: no makers', stats: { perVersion } };
  for (const v of bibles) {
    const bible = bibleOf(v, versesOf);
    for (let seed = 1; seed <= seeds; seed++) {
      let result;
      const extra = blanks ? { blanks: { bible: blanks.abbr, verses: blanks.verses ?? {}, slips: blanks.slips ?? {} }, fillBible: bibleOf(blanks.abbr, versesOf) } : {};
      try { result = makers.makeSection({ section, badge, catalog, bible, seed, ...extra }); } catch (e) { err(where(v, seed, section.section), `the makers failed (${e.message})`); continue; }
      let n = 0, sec = 0;
      const perStep = {};
      for (const { step, questions, seconds } of result.steps) {
        let size = 0;
        sec += seconds;
        for (const q of questions) {
          size += q.count ?? 1;
          const kind = [q.maker, String(q.id ?? '').split('.')[0]].find((k) => REMOVED_MAKERS.has(k));
          if (kind) err(where(v, seed, step.key), `a "${kind}" question was made: that kind no longer exists`);
          if (q.choices) {
            if (new Set(q.choices.map((c) => norm(c))).size !== q.choices.length) err(where(v, seed, step.key), `${q.maker} at ${ref(q.verses[0])}: two choices are the same`);
            if (q.choices.length !== 4) err(where(v, seed, step.key), `${q.maker} has ${q.choices.length} choices`);
          }
        }
        n += size;
        perStep[step.key] = size;
        if (size < (step.stage === 'check' ? 2 : 4)) err(`${v} step ${step.key}`, `only ${size} questions can be made`);
        else if (size < 6 && seed === 1) warn(`${v} step ${step.key}`, `only ${size} questions`);
      }
      if (seed === 1) { perVersion[v] = { questions: n, seconds: sec, perStep }; lines.push(`  ${v}: ${n} questions, ${Math.round(sec / 60)} min`); }
    }
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)], lines, stats: { perVersion } };
}
