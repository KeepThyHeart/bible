// Reads an Explore content folder (`badges.json` + `sections/<book>.<section>.json`) and turns it into the content
// shape build-explore.mjs checks and writes. Nothing here opens a database or writes a file.
//
//   readContentDir(dir)                      -> { badges, sections: [{ file, data | null, error? }] }
//   assembleFolder(folder, options)          -> { content, errors, warnings, notes, sizes }
//
// options: versesOf(abbr, start, end), bibles (['KJV', ...]), limits (see section-checks.mjs), devPartial.
// Errors and warnings are `{ code, badge, section, message }` records with the message already naming
// the badge and section, like the ones from checkContent.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkSection } from './section-checks.mjs';
import { sizeLine } from './size-line.mjs';

const isStr = (v) => typeof v === 'string';
const isInt = (v) => Number.isInteger(v);

/**
 * Stage questions a minute: about 2.4 (24 questions in the 10 minutes of a section review). A stage must find
 * minutes x this many different questions in the sections it covers, so no question repeats inside it. The pool of a
 * section is its written questions (spares excluded) plus the questions its steps ask the app to make (the
 * check step's `review` fill is not new). The sections a level covers are the required ones and, worst case, its
 * fewest-question electives.
 */
export const STAGE_QUESTIONS_PER_MINUTE = 2.4;
const MIXES_PATCH = ['sections', 'mixed', 'book'];
const HELPS = ['bank', 'letters', 'none'];
export const MAX_STAGES = 3;

/** Review minutes by section minutes (design section 9): up to 35 -> 5, up to 60 -> 8, more -> 10. */
export const reviewMinutesFor = (minutes) => (minutes <= 35 ? 5 : minutes <= 60 ? 8 : 10);

export function readContentDir(dir) {
  const badgesFile = join(dir, 'badges.json');
  const out = { badges: null, badgesError: null, sections: [] };
  if (!existsSync(badgesFile)) out.badgesError = `${badgesFile} does not exist`;
  else { try { out.badges = JSON.parse(readFileSync(badgesFile, 'utf8')); } catch (e) { out.badgesError = `badges.json is not valid JSON (${e.message})`; } }
  const sdir = join(dir, 'sections');
  for (const file of existsSync(sdir) ? readdirSync(sdir).filter((f) => f.endsWith('.json')).sort() : []) {
    try { out.sections.push({ file, data: JSON.parse(readFileSync(join(sdir, file), 'utf8')) }); }
    catch (e) { out.sections.push({ file, data: null, error: `not valid JSON (${e.message})` }); }
  }
  return out;
}

export function assembleFolder(folder, options = {}) {
  const errors = [], warnings = [], notes = [], sizes = [];
  const label = (badge, section) => `badge "${badge ?? '?'}"${section != null ? `, section "${section}"` : ''}`;
  const err = (code, badge, section, reason) => errors.push({ code, badge, section: section ?? null, message: `${label(badge, section)}: ${reason}` });
  const warn = (code, badge, section, reason) => warnings.push({ code, badge, section: section ?? null, message: `${label(badge, section)}: ${reason}` });
  const partial = !!options.devPartial;
  const empty = { content: { badges: [] }, errors, warnings, notes, sizes };

  if (folder.badgesError) { errors.push({ code: 'badges-file', badge: null, section: null, message: `badges.json: ${folder.badgesError}` }); return empty; }
  const listed = folder.badges?.badges;
  if (!Array.isArray(listed) || listed.length === 0) { errors.push({ code: 'content-shape', badge: null, section: null, message: 'badges.json has no badges array' }); return empty; }
  if (partial) notes.push('DEV-PARTIAL build: sections without a file are left out and levels are clamped. Not for release.');
  if (!options.versesOf) notes.push('No Bible text given: that verses exist, quote wording, wording tied to one version, usable verses for blanks and coverage were not checked.');

  // ---- which file belongs to which listed section ----
  const badgeKeys = new Set(listed.map((b) => b?.key));
  const files = new Map(); // "badge/section" -> { file, data }
  for (const f of folder.sections) {
    if (!f.data) { errors.push({ code: 'section-json', badge: null, section: null, message: `sections/${f.file}: ${f.error}` }); continue; }
    const bk = f.data.badge, sk = f.data.section, id = `${bk}/${sk}`;
    if (!badgeKeys.has(bk)) { err('section-file-unlisted', bk, sk, `sections/${f.file} is for a badge that badges.json does not list`); continue; }
    if (!listed.find((b) => b.key === bk).sections?.some((s) => s?.key === sk)) { err('section-file-unlisted', bk, sk, `sections/${f.file} is not in the badge's section list in badges.json`); continue; }
    if (files.has(id)) { err('section-file-duplicate', bk, sk, `has two files: sections/${files.get(id).file} and sections/${f.file}`); continue; }
    files.set(id, f);
  }

  const badges = [];
  for (const b of listed) {
    const bk = b?.key;
    if (!isStr(bk) || bk === '') { err('key-empty', bk, null, 'badge key is empty'); continue; }
    const sections = Array.isArray(b.sections) ? b.sections : [];
    const present = [], missing = [];
    for (const s of sections) {
      if (!isStr(s?.key) || s.key === '') { err('key-empty', bk, null, 'a section key is empty'); continue; }
      (files.has(`${bk}/${s.key}`) ? present : missing).push(s);
    }
    if (missing.length && !partial) for (const s of missing) err('section-file-missing', bk, s.key, `is listed in badges.json but has no file (sections/${bk.replace(/^kth\./, '')}.${s.key}.json)`);
    if (partial && present.length === 0) { notes.push(`badge ${bk}: no section files at all, so the badge is left out`); continue; }
    if (partial && missing.length) notes.push(`badge ${bk}: ${present.length} of ${sections.length} sections present; left out: ${missing.map((s) => s.key).join(', ')}`);

    // ---- section files ----
    const people = {};
    for (const [lang, m] of Object.entries(b.people ?? {})) people[lang] = { ...m };
    const outSections = [], stats = new Map();
    for (const s of present) {
      const f = files.get(`${bk}/${s.key}`), d = f.data;
      const res = checkSection(d, { fileName: f.file, versesOf: options.versesOf, bibles: options.bibles, limits: options.limits });
      for (const m of res.errors) err('section-file', bk, s.key, m);
      for (const m of res.warnings) warn('section-warning', bk, s.key, m);
      stats.set(s.key, res.stats);
      const lang = String(d.lang);
      if (!res.errors.length && d.target?.reviewMinutes !== undefined && !(isInt(d.target.reviewMinutes) && d.target.reviewMinutes >= 3 && d.target.reviewMinutes <= 15)) err('review-minutes', bk, s.key, 'target.reviewMinutes must be a whole number from 3 to 15');
      // One name per person key, badge and language.
      for (const [pk, name] of Object.entries(!res.errors.length && d.people && typeof d.people === 'object' ? d.people : {})) {
        const was = people[lang]?.[pk];
        if (was !== undefined && was !== name) err('person-conflict', bk, s.key, `person "${pk}" is named "${name}" here but "${was}" elsewhere in this badge (${lang}); a person key has one name per badge and language`);
        else (people[lang] ??= {})[pk] = name;
      }
      outSections.push({
        key: s.key, group: s.group, required: !!s.required, after: s.after ?? [],
        title: { [lang]: d.title }, ...(d.summary ? { summary: { [lang]: d.summary } } : {}),
        passages: d.passages, ...(d.reading ? { reading: d.reading } : {}), keyVerses: d.keyVerses, ...(d.noBlank ? { noBlank: d.noBlank } : {}),
        points: (Array.isArray(d.points) ? d.points : []).filter((p) => p && typeof p === 'object').map((p) => ({ key: p.key, range: p.range, ...(p.title ? { title: { [lang]: p.title } } : {}) })),
        quotes: (Array.isArray(d.quotes) ? d.quotes : []).filter((q) => q && typeof q === 'object'),
        activities: ['steps'], // one row of an unknown kind: an older app then says "Needs a newer version of the app"
        stepped: true, step: d,
      });
    }

    // ---- badge-level rules for stages ----
    const levels = (b.levels ?? []).map((l) => ({ ...l }));
    const poolOf = (key) => { const st = stats.get(key); return st ? st.written + st.madeFromBank : 0; };
    const stageOk = checkStages(bk, levels, err);
    // A badge with a listed section missing is reported by that and by its section files only: the rest would be
    // consequences (electives, pools, "after" rows naming the missing section).
    if (missing.length && !partial) continue;
    if (stageOk) {
      const req = present.filter((s) => s.required), electives = present.filter((s) => !s.required).map((s) => poolOf(s.key)).sort((a, c) => a - c);
      for (const l of levels) {
        const covered = req.reduce((n, s) => n + poolOf(s.key), 0) + electives.slice(0, l.electives).reduce((n, x) => n + x, 0);
        for (const [i, st] of (l.stages ?? []).entries()) {
          const need = Math.ceil(st.minutes * STAGE_QUESTIONS_PER_MINUTE);
          if (covered < need) (partial ? warn : err)('stage-pool', bk, null, `level ${l.level} stage ${i + 1}: ${st.minutes} minutes need about ${need} different questions (${STAGE_QUESTIONS_PER_MINUTE} a minute), but the sections it covers hold only ${covered}`);
        }
      }
    }

    // ---- dev-partial: clamp what the missing sections leave unreachable ----
    const kept = new Set(present.map((s) => s.key));
    const outBadge = {
      key: bk, version: b.version, books: b.books, title: b.title, ...(b.summary ? { summary: b.summary } : {}), difficulty: b.difficulty, art: b.art,
      ...(b.requires ? { requires: b.requires } : {}), ...(b.reviewStatus ? { reviewStatus: b.reviewStatus } : {}), ...(b.reviewedBy ? { reviewedBy: b.reviewedBy } : {}),
      groups: b.groups ?? [], levels, people, stepped: true, sections: outSections,
    };
    if (partial && missing.length) clamp(outBadge, kept, notes, bk);
    badges.push(outBadge);

    // ---- the size line ----
    if (stageOk) {
      const line = sizeLine({
        sections: outSections.map((s) => ({ key: s.key, required: s.required, steps: Array.isArray(s.step.steps) ? s.step.steps.length : 0, reviewMinutes: s.step.target?.reviewMinutes ?? reviewMinutesFor(s.step.target?.minutes ?? 0) })),
        levels: outBadge.levels,
      });
      sizes.push(`${bk}${partial && missing.length ? ' (partial)' : ''}: ${line}`);
    }
  }
  if (badges.length === 0 && !errors.length) errors.push({ code: 'no-badges', badge: null, section: null, message: 'no badge has any section file' });
  return { content: { badges }, errors, warnings, notes, sizes };
}

/** Stage rules of one badge. Returns true when the stage data is usable for the pool check. */
function checkStages(bk, levels, err) {
  let ok = true;
  for (const l of levels) {
    const st = l.stages;
    const bad = (code, reason) => { err(code, bk, null, `level ${l.level}: ${reason}`); ok = false; };
    if (!Array.isArray(st) || st.length === 0) { bad('stages-missing', 'no review stages; every level needs "stages"'); continue; }
    if (st.length > MAX_STAGES) bad('stages-count', `${st.length} stages; at most ${MAX_STAGES}`);
    if (l.level >= 2 && st.length !== 1) bad('stages-star', `a star level has exactly one stage, not ${st.length}`);
    let prev = 0;
    st.forEach((s, i) => {
      const n = i + 1;
      if (s?.stage !== undefined && s.stage !== n) bad('stages-order', `stages must run 1, 2, 3 in order; position ${n} says stage ${s.stage}`);
      if (!isInt(s?.minutes) || s.minutes < 1) bad('stage-minutes', `stage ${n}: minutes must be a positive whole number`);
      const mixes = l.level === 1 ? MIXES_PATCH : ['star'];
      if (!mixes.includes(s?.mix)) bad('stage-mix', `stage ${n}: mix "${s?.mix}" is not one of ${mixes.join(', ')}`);
      if (!HELPS.includes(s?.help)) bad('stage-help', `stage ${n}: help "${s?.help}" is not one of ${HELPS.join(', ')}`);
      if (!isInt(s?.needsReviews) || s.needsReviews < 0 || s.needsReviews > 3) bad('stage-reviews', `stage ${n}: needsReviews must be 0 to 3`);
      else { if (s.needsReviews < prev) bad('stage-reviews-fall', `stage ${n}: needsReviews ${s.needsReviews} is lower than the stage before (${prev}); it never falls`); prev = Math.max(prev, s.needsReviews); }
      if (!isInt(s?.gapDays) || s.gapDays < 0) bad('stage-gap', `stage ${n}: gapDays must be a whole number, 0 or more`);
    });
  }
  return ok;
}

/** --dev-partial: with sections missing, make the levels reachable again and say exactly what was changed. */
function clamp(b, kept, notes, bk) {
  const electiveSections = b.sections.filter((s) => !s.required);
  for (const s of b.sections) {
    const before = s.after ?? [];
    const after = before.filter((a) => kept.has(isStr(a) ? a : (a?.section ?? a?.key)));
    for (const a of before) if (!after.includes(a)) notes.push(`badge ${bk}: section ${s.key} no longer comes after ${isStr(a) ? a : (a.section ?? a.key)} (not present)`);
    s.after = after;
  }
  for (const l of b.levels) {
    const have = electiveSections.length;
    if (l.electives > have) { notes.push(`badge ${bk}: level ${l.level} electives ${l.electives} -> ${have} (only ${have} elective sections present)`); l.electives = have; }
    const mins = { ...(l.groupMinimums ?? {}) };
    for (const [g, m] of Object.entries(mins)) {
      const n = electiveSections.filter((s) => s.group === g).length;
      if (m > n) { notes.push(`badge ${bk}: level ${l.level} group "${g}" minimum ${m} -> ${n} (only ${n} elective sections present)`); if (n > 0) mins[g] = n; else delete mins[g]; }
    }
    let sum = Object.values(mins).reduce((a, c) => a + c, 0);
    for (const g of Object.keys(mins).reverse()) while (sum > l.electives && mins[g] > 0) { mins[g]--; sum--; notes.push(`badge ${bk}: level ${l.level} group "${g}" minimum lowered to ${mins[g]} (the level's electives are ${l.electives})`); if (mins[g] === 0) delete mins[g]; }
    if (l.groupMinimums) l.groupMinimums = mins;
  }
}
