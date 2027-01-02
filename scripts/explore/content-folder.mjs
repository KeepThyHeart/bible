// Reads an Explore content folder (`badges.json`, `sections/<book>.<section>.json`, `blanks/<book>.<section>.txt` and
// `catalogs/<book>.json`) and turns
// it into the content shape build-explore.mjs checks and writes. Nothing here opens a database or writes a file.
//
//   readContentDir(dir)                      -> { badges, sections: [{ file, data | null, error? }], catalogs: [{ file, data | null, error? }] }
//   assembleFolder(folder, options)          -> { content, errors, warnings, notes, sizes }
//
// options: versesOf(abbr, start, end), bibles (['KJV', ...]), limits (see section-checks.mjs), devPartial,
// makers (from make-check.mjs `loadMakers()`: absent or unavailable = the rules that need them are skipped, with a note),
// seeds (default 2).
// Errors and warnings are `{ code, badge, section, message }` records with the message already naming
// the badge and section, like the ones from checkContent.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkCatalog, checkSection } from './section-checks.mjs';
import { checkMade } from './make-check.mjs';
import { sizeLine } from './size-line.mjs';

const isStr = (v) => typeof v === 'string';
const isInt = (v) => Number.isInteger(v);

/**
 * Stage questions a minute, as the app counts them. A stage must find minutes x this many different questions in the sections it
 * covers, so no question repeats inside it. The pool of a section is what its steps make in one run of the first Bible version
 * checked; without makers the pools cannot be counted and the check is skipped with a note. The sections a level covers are the
 * required ones and, worst case, its fewest-question electives.
 */
export const STAGE_QUESTIONS_PER_MINUTE = 1.8;
const MIXES_PATCH = ['sections', 'mixed', 'book'];
const HELPS = ['tap', 'more', 'none', 'bank', 'letters'];
/** The older names of the help are written as the new ones. */
const HELP_NOW = { bank: 'tap', letters: 'more' };
export const MAX_STAGES = 3;
/** Stage numbers are stored in progress and never used again, so a new review takes the next number. */
export const MAX_STAGE_NUMBER = 9;

/** Minutes of a section review when badges.json does not say. */
export const reviewMinutesFor = () => 5;

export function readContentDir(dir) {
  const badgesFile = join(dir, 'badges.json');
  const out = { badges: null, badgesError: null, sections: [], catalogs: [], blanks: [] };
  if (!existsSync(badgesFile)) out.badgesError = `${badgesFile} does not exist`;
  else { try { out.badges = JSON.parse(readFileSync(badgesFile, 'utf8')); } catch (e) { out.badgesError = `badges.json is not valid JSON (${e.message})`; } }
  const sdir = join(dir, 'sections');
  for (const file of existsSync(sdir) ? readdirSync(sdir).filter((f) => f.endsWith('.json')).sort() : []) {
    try { out.sections.push({ file, data: JSON.parse(readFileSync(join(sdir, file), 'utf8')) }); }
    catch (e) { out.sections.push({ file, data: null, error: `not valid JSON (${e.message})` }); }
  }
  const bdir = join(dir, 'blanks');
  for (const file of existsSync(bdir) ? readdirSync(bdir).filter((f) => f.endsWith('.txt')).sort() : []) out.blanks.push({ file, text: readFileSync(join(bdir, file), 'utf8') });
  const cdir = join(dir, 'catalogs');
  for (const file of existsSync(cdir) ? readdirSync(cdir).filter((f) => f.endsWith('.json')).sort() : []) {
    try { out.catalogs.push({ file, data: JSON.parse(readFileSync(join(cdir, file), 'utf8')) }); }
    catch (e) { out.catalogs.push({ file, data: null, error: `not valid JSON (${e.message})` }); }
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
  if (folder.badges.format !== 'explore-badges/2') { errors.push({ code: 'badges-format', badge: null, section: null, message: `badges.json: format is ${JSON.stringify(folder.badges.format)}, not "explore-badges/2"` }); return empty; }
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

  // ---- which blanks file belongs to which listed section ----
  const blankFiles = new Map(); // "badge/section" -> { file, text }
  for (const f of folder.blanks ?? []) {
    const hit = listed.flatMap((b) => (b?.sections ?? []).map((s) => ({ bk: b.key, sk: s?.key }))).find((x) => `${String(x.bk).replace(/^kth\./, '')}.${x.sk}.txt` === f.file);
    if (!hit) { errors.push({ code: 'blanks-file-unlisted', badge: null, section: null, message: `blanks/${f.file} is not for a section that badges.json lists (name it <book>.<section>.txt)` }); continue; }
    blankFiles.set(`${hit.bk}/${hit.sk}`, f);
  }

  // ---- which catalog belongs to which badge ----
  const catalogs = new Map(); // badge key -> { file, data }
  for (const f of folder.catalogs ?? []) {
    if (!f.data) { errors.push({ code: 'catalog-json', badge: null, section: null, message: `catalogs/${f.file}: ${f.error}` }); continue; }
    const bk = f.data.badge;
    if (!badgeKeys.has(bk)) { err('catalog-unlisted', bk, null, `catalogs/${f.file} is for a badge that badges.json does not list`); continue; }
    if (catalogs.has(bk)) { err('catalog-duplicate', bk, null, `has two catalogs: catalogs/${catalogs.get(bk).file} and catalogs/${f.file}`); continue; }
    catalogs.set(bk, f);
  }

  const makers = options.makers;
  const seeds = options.seeds ?? 2;
  const canMake = !!(options.versesOf && makers?.available);
  let makeNoted = !!options.skipMakeCheck; // skipped on purpose: build-explore.mjs says so itself
  const noteNoMake = () => {
    if (makeNoted) return;
    makeNoted = true;
    notes.push(!options.versesOf ? 'The rule "every section is made in KJV, BSB and ASV with two seeds" was not run: no Bible text given.' : `The rule "every section is made in KJV, BSB and ASV with two seeds" was not run, and stage pools were not counted (${makers?.reason ?? 'skipped: no makers given'}).`);
  };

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

    // ---- the catalog ----
    const catFile = catalogs.get(bk);
    let catalog = null;
    if (!catFile) (partial ? notes.push.bind(notes) : (m) => err('catalog-missing', bk, null, m))(partial ? `badge ${bk}: no catalog (catalogs/${bk.replace(/^kth\./, '')}.json); names, gaps and who-said questions are left out` : `has no catalog (catalogs/${bk.replace(/^kth\./, '')}.json)`);
    else {
      const res = checkCatalog(catFile.data, { fileName: catFile.file, versesOf: options.versesOf, bibles: options.bibles, limits: options.limits });
      for (const m of res.errors) err('catalog', bk, null, `catalog: ${m}`);
      for (const m of res.warnings) warn('catalog-warning', bk, null, `catalog: ${m}`);
      if (!res.errors.length) catalog = catFile.data;
    }

    // ---- section files ----
    const people = {};
    for (const [lang, m] of Object.entries(b.people ?? {})) people[lang] = { ...m };
    if (catalog) for (const e of catalog.entries ?? []) if (isStr(e.name) && e.name !== '') (people[catalog.lang] ??= {})[e.key] = e.name;
    const outSections = [], stats = new Map();
    const blankBibles = { en: 'KJV', ...(folder.badges.blankBibles ?? {}), ...(b.blankBibles ?? {}) };
    for (const [lang, abbr] of Object.entries(blankBibles)) if (!isStr(abbr) || abbr === '') err('blank-bible', bk, null, `blankBibles "${lang}" must name a Bible version`);
    const slipSize = b.slips;
    if (slipSize !== undefined && !(isInt(slipSize?.single) && slipSize.single >= 1 && isInt(slipSize?.words) && slipSize.words >= 1 && slipSize.words <= 6)) err('slips-size', bk, null, 'slips must be { single, words }: whole numbers, words from 1 to 6');
    for (const s of present) {
      const f = files.get(`${bk}/${s.key}`), d = f.data;
      const lang0 = String(d.lang);
      const official = isStr(blankBibles[lang0]) ? blankBibles[lang0].toUpperCase() : undefined;
      const bf = blankFiles.get(`${bk}/${s.key}`);
      if (bf && !official) err('blanks-no-bible', bk, s.key, `has a blanks file but "${lang0}" has no official Bible version (set "blankBibles" in badges.json)`);
      if (official && options.versesOf && options.bibles && !options.bibles.includes(official)) notes.push(`badge ${bk}, section ${s.key}: the official version ${official} has no text here, so its blanks and slips were not checked against it`);
      const res = checkSection(d, { fileName: f.file, versesOf: options.versesOf, bibles: options.bibles, limits: options.limits, meta: s, blanks: bf ? bf.text : null, blankBible: official });
      for (const m of res.errors) err('section-file', bk, s.key, m);
      for (const m of res.warnings) warn('section-warning', bk, s.key, m);
      const st = { ...res.stats };
      stats.set(s.key, st);
      const lang = String(d.lang);
      if (s.reviewMinutes !== undefined && !(isInt(s.reviewMinutes) && s.reviewMinutes >= 3 && s.reviewMinutes <= 15)) err('review-minutes', bk, s.key, 'reviewMinutes in badges.json must be a whole number from 3 to 15');
      if (!isInt(s.minutes) || s.minutes < 1) err('section-minutes', bk, s.key, 'minutes in badges.json must be a whole number of 1 or more');
      // One name per person key, badge and language.
      for (const [pk, name] of Object.entries(!res.errors.length && d.people && typeof d.people === 'object' ? d.people : {})) {
        const was = people[lang]?.[pk];
        // A catalog entry names its person for the whole badge; a section that words it another way only gets a warning.
        if (catalog && lang === catalog.lang && catalog.entries?.some((e) => e.key === pk)) { if (was !== undefined && was !== name) warn('person-name', bk, s.key, `person "${pk}" is named "${name}" here; the catalog's name "${was}" is used`); continue; }
        if (was !== undefined && was !== name) err('person-conflict', bk, s.key, `person "${pk}" is named "${name}" here but "${was}" elsewhere in this badge (${lang}); a person key has one name per badge and language`);
        else (people[lang] ??= {})[pk] = name;
      }
      // Every section is made in KJV, BSB and ASV with two seeds (section-checks cannot do this: it needs the makers).
      if (!res.errors.length && catalog && options.versesOf) {
        if (canMake) {
          const made = checkMade({ makers, section: d, badge: b, catalog, versesOf: options.versesOf, bibles: options.bibles ?? ['KJV'], seeds, blanks: official && bf ? { abbr: official, ...res.blanks } : undefined });
          for (const m of made.errors) err('section-made', bk, s.key, m);
          for (const m of made.warnings) warn('section-made-warning', bk, s.key, m);
          const first = Object.values(made.stats.perVersion)[0];
          st.made = first ? first.questions : undefined;
        } else noteNoMake();
      }
      outSections.push({
        key: s.key, group: s.group, required: !!s.required, after: s.after ?? [],
        title: { [lang]: d.title }, ...(d.summary ? { summary: { [lang]: d.summary } } : {}),
        passages: d.passages, ...(d.reading ? { reading: d.reading } : {}), keyVerses: d.keyVerses, ...(d.noBlank ? { noBlank: d.noBlank } : {}), ...(d.noPlace ? { noPlace: d.noPlace } : {}), ...(d.noOrder ? { noOrder: d.noOrder } : {}),
        points: pointsFromList(d.list, lang),
        quotes: (Array.isArray(d.quotes) ? d.quotes : []).filter((q) => q && typeof q === 'object'),
        activities: ['steps'], // one row of an unknown kind: an older app then says "Needs a newer version of the app"
        blanks: bf && official ? { abbr: official, ...res.blanks } : undefined,
        // For the topics: what of the passage is not offered as a wrong choice.
        passageIds: options.versesOf && Array.isArray(d.passages) ? d.passages.flatMap(([a, z]) => (options.versesOf(official ?? 'KJV', a, z) ?? []).map((v) => v.id)) : null,
        stepped: true, step: d, minutes: s.minutes, reviewMinutes: s.reviewMinutes ?? reviewMinutesFor(s.minutes ?? 0),
      });
    }

    // ---- badge-level rules for stages ----
    const levels = (b.levels ?? []).map((l) => ({ ...l, ...(Array.isArray(l.stages) ? { stages: l.stages.map((st) => ({ ...st, ...(HELP_NOW[st?.help] ? { help: HELP_NOW[st.help] } : {}) })) } : {}) }));
    const helpOld = (b.levels ?? []).flatMap((l) => (Array.isArray(l.stages) ? l.stages : [])).some((st) => HELP_NOW[st?.help]);
    if (helpOld) notes.push(`badge ${bk}: stage help "bank" and "letters" are written as "tap" and "more"`);
    const poolOf = (key) => stats.get(key)?.made ?? 0;
    const stageOk = checkStages(bk, levels, err);
    // A badge with a listed section missing is reported by that and by its section files only: the rest would be
    // consequences (electives, pools, "after" rows naming the missing section).
    if (missing.length && !partial) continue;
    const poolsKnown = present.every((s) => stats.get(s.key)?.made !== undefined);
    if (stageOk && poolsKnown) {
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
      groups: b.groups ?? [], levels, people, stepped: true, sections: outSections, ...(catalog ? { catalog } : {}),
      blankBibles, ...(slipSize ? { slips: slipSize } : {}),
    };
    if (partial && missing.length) clamp(outBadge, kept, notes, bk);
    badges.push(outBadge);

    // ---- the size line ----
    if (stageOk) {
      const line = sizeLine({
        sections: outSections.map((s) => ({ key: s.key, required: s.required, steps: Array.isArray(s.step.steps) ? s.step.steps.length : 0, reviewMinutes: s.reviewMinutes, ...(isInt(s.minutes) ? { minutes: s.minutes } : {}) })),
        levels: outBadge.levels,
      });
      sizes.push(`${bk}${partial && missing.length ? ' (partial)' : ''}: ${line}`);
    }
  }
  if (badges.length === 0 && !errors.length) errors.push({ code: 'no-badges', badge: null, section: null, message: 'no badge has any section file' });
  return { content: { badges }, errors, warnings, notes, sizes };
}

/**
 * The points of a section's picture and "put in order" path, filled from its list: an even choice of about six lines
 * (the first and last included; lines told out of order are left out), each with the line's words.
 */
export function pointsFromList(list, lang, count = 6) {
  const items = (Array.isArray(list?.items) ? list.items : []).filter((e) => e && !e.unordered && Array.isArray(e.verses));
  const pick = items.length <= count ? items : Array.from({ length: count }, (_, i) => items[Math.round((i * (items.length - 1)) / (count - 1))]);
  return [...new Set(pick)].map((e) => ({ key: e.key, range: e.verses }));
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
      const no = s?.stage ?? n, before = i > 0 ? st[i - 1]?.stage ?? i : 0;
      if (!isInt(no) || no <= before || no > MAX_STAGE_NUMBER) bad('stages-order', `stage numbers must rise, up to ${MAX_STAGE_NUMBER}; position ${n} says stage ${s?.stage}`);
      if (!isInt(s?.minutes) || s.minutes < 1) bad('stage-minutes', `stage ${n}: minutes must be a positive whole number`);
      const mixes = l.level === 1 ? MIXES_PATCH : ['star'];
      if (!mixes.includes(s?.mix)) bad('stage-mix', `stage ${n}: mix "${s?.mix}" is not one of ${mixes.join(', ')}`);
      if (!HELPS.includes(s?.help)) bad('stage-help', `stage ${n}: help "${s?.help}" is not one of tap, more, none`);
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
