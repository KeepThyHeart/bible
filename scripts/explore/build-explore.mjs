#!/usr/bin/env node
// Builds an Explore module database (explore_core.db) from content and a folder of art.
//
//   node scripts/explore/build-explore.mjs --content <folder | json> --art <dir> --out <db>
//        [--bibles <dir> | --modules-dir <dir>] [--bible-uuid ABBR=uuid ...] [--abbreviation EXPLORE] [--uuid <uuid>]
//        [--content-version 1] [--license SPDX] [--dev-partial] [--limits <json | file>]
//        [--skip-make-check] [--makers <module>] [--seeds 2]
//
//   --content <folder>   the stepped format: badges.json (explore-badges/2) + sections/<book>.<section>.json
//                        (explore-section/5) + blanks/<book>.<section>.txt + catalogs/<book>.json (explore-catalog/1) (strict: every listed
//                        section has exactly one file and the reverse, and every badge has its catalog). A .json
//                        file is the older single-file format (activities, no steps).
//   --bibles <dir>       the folder with bible_*.db (same as --modules-dir): module uuids and verse text, so the
//                        rules that need verse text run. Without it they are skipped and the build says so.
//   --dev-partial        folders only; for development, never for release. Sections without a file are left out of
//                        the module, and `after` rows, level electives and group minimums are clamped; every change
//                        is printed as a note and the module's content version ends in "-partial".
//                        The official Bible version of a language (badges.json "blankBibles", default en: KJV) needs a
//                        module uuid like any version named in a catalog; blanks and slips are written for it.
//   --check-bibles A,B   the versions the section rules check text against (default KJV,BSB,ASV; KJV is required).
//   --limits <json|file> overrides of the section rules (a small test fixture needs fewer questions per step).
//   --makers <module>    the question makers for the rule "every section is made in KJV, BSB and ASV with two seeds"
//                        (default: the compiled core makers; see make-check.mjs). Without any the rule is skipped, with
//                        a note. --skip-make-check leaves it out on purpose (small fixtures).
//
// Also importable: `buildExplore(options)` and `checkContent(content, options)`.
// The schema comment block at the end of packages/core/sql/schemas/initial/Explore.sql lists the checks this
// builder enforces. Every failure names the badge, the section (when there is one) and the reason; nothing is
// written unless every check passes (the database is built beside the target and renamed into place).
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleFolder, readContentDir, reviewMinutesFor } from './content-folder.mjs';
import { loadMakers } from './make-check.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCHEMA_PATH = join(repoRoot, 'packages', 'core', 'sql', 'schemas', 'initial', 'Explore.sql');
const PLAYABLE_WITHOUT_WHO_SAID = new Set(['order', 'blanks', 'odd']);
const BADGE_SIZES = [720, 160];
const EMBLEM_SIZE = 160;
const MAX_ENUMERATED_ELECTIVES = 20;

/** Thrown when any check fails. `errors` holds `{code, badge, section, message}` records. */
export class ExploreBuildError extends Error {
  constructor(errors) {
    super(errors.map((e) => e.message).join('\n'));
    this.name = 'ExploreBuildError';
    this.errors = errors;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Art
// ---------------------------------------------------------------------------------------------------------------

/** Reads `<art_key>-<size>[.local].(png|webp)` files. Returns Map("key|size" -> {artKey,size,mime,data,file}). */
export function readArtDir(dir) {
  const art = new Map();
  if (!dir) return art;
  for (const file of readdirSync(dir).sort()) {
    const m = /^(.+)-(\d+)(?:\.local)?\.(png|webp)$/i.exec(file);
    if (!m) continue;
    const id = `${m[1]}|${Number(m[2])}`;
    if (art.has(id)) throw new ExploreBuildError([{ code: 'art-duplicate', badge: null, section: null, message: `art: ${file} duplicates ${art.get(id).file} (same key and size)` }]);
    art.set(id, { artKey: m[1], size: Number(m[2]), mime: m[3].toLowerCase() === 'png' ? 'image/png' : 'image/webp', data: readFileSync(join(dir, file)), file });
  }
  return art;
}

// ---------------------------------------------------------------------------------------------------------------
// Bible modules (uuid + verse text)
// ---------------------------------------------------------------------------------------------------------------

function openDb(file, options) {
  const Database = createRequire(join(repoRoot, 'package.json'))('better-sqlite3');
  return new Database(file, options);
}

/** Scans `dir` for Bible module dbs. Returns Map(ABBR upper -> {uuid, file}). */
export function scanBibleModules(dir) {
  const found = new Map();
  if (!dir) return found;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.db')) continue;
    let db;
    try {
      db = openDb(join(dir, f), { readonly: true });
      const row = db.prepare('SELECT module_uuid, abbreviation, module_type FROM module_info WHERE info_id = 1').get();
      if (row && row.module_type === 'bible' && row.abbreviation) found.set(String(row.abbreviation).toUpperCase(), { uuid: row.module_uuid, file: join(dir, f) });
    } catch { /* not a module db */ } finally { db?.close(); }
  }
  return found;
}

/**
 * Text providers reading bible_verse from the scanned Bible dbs. Returns
 * `{ verseText(abbr, verseId), versesOf(abbr, start, end) -> [{id, text}], abbrs, close }`.
 */
export function bibleDirVerseText(bibles) {
  const open = new Map();
  const stmt = (abbr, sql, key) => {
    const b = bibles.get(String(abbr).toUpperCase());
    if (!b) return undefined;
    let st = open.get(b.file);
    if (!st) { const db = openDb(b.file, { readonly: true }); st = { db, one: db.prepare('SELECT text FROM bible_verse WHERE verse_id = ?'), range: db.prepare('SELECT verse_id AS id, text FROM bible_verse WHERE verse_id BETWEEN ? AND ? ORDER BY verse_id') }; open.set(b.file, st); }
    return st[key];
  };
  const clean = (t) => String(t).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const verseText = (abbr, verseId) => { const t = stmt(abbr, null, 'one')?.get(verseId)?.text; return t === undefined ? undefined : clean(t); };
  const versesOf = (abbr, a, z) => (stmt(abbr, null, 'range')?.all(a, z) ?? []).map((r) => ({ id: r.id, text: clean(r.text) }));
  return { verseText, versesOf, abbrs: [...bibles.keys()], close: () => { for (const s of open.values()) s.db.close(); open.clear(); } };
}

// ---------------------------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------------------------

const isStr = (v) => typeof v === 'string';
const isInt = (v) => Number.isInteger(v);
const bookOf = (id) => Math.floor(id / 1_000_000);

function validVerseId(id) {
  if (!isInt(id) || id <= 0) return false;
  const book = bookOf(id), chapter = Math.floor(id / 1000) % 1000, verse = id % 1000;
  return book >= 1 && book <= 66 && chapter >= 1 && verse >= 1;
}

function normWords(s) {
  return ` ${String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')} `;
}

/**
 * Runs every check. Returns `{errors, warnings}` (arrays of `{code,badge,section,message}`); never throws on bad content.
 * options: `art` (Map from readArtDir), `verseText(abbr, verseId)` (optional), `bibleUuids` (ABBR -> uuid, optional).
 */
export function checkContent(content, options = {}) {
  const errors = [];
  const warnings = [];
  const art = options.art ?? new Map();
  const uuids = new Map(Object.entries(options.bibleUuids ?? {}).map(([k, v]) => [k.toUpperCase(), v]));
  const label = (badge, section) => `badge "${badge ?? '?'}"${section != null ? `, section "${section}"` : ''}`;
  const err = (code, badge, section, reason) => errors.push({ code, badge, section: section ?? null, message: `${label(badge, section)}: ${reason}` });
  const warn = (code, badge, section, reason) => warnings.push({ code, badge, section: section ?? null, message: `${label(badge, section)}: ${reason}` });

  if (!content || !Array.isArray(content.badges) || content.badges.length === 0) {
    err('content-shape', null, null, 'content has no badges array');
    return { errors, warnings };
  }
  let quoteChecked = false, quoteSkipWarned = false;
  const badgeKeys = new Set();
  const requiresGraph = new Map();

  for (const b of content.badges) {
    const bk = b?.key;
    if (!isStr(bk) || bk.trim() === '') { err('key-empty', bk, null, 'badge key is empty'); continue; }
    if (badgeKeys.has(bk)) err('key-duplicate', bk, null, 'duplicate badge key');
    badgeKeys.add(bk);
    if (!isInt(b.version) || b.version < 1) err('version', bk, null, 'version must be a positive integer');
    if (!Array.isArray(b.books) || b.books.length === 0 || !b.books.every((x) => isInt(x) && x >= 1 && x <= 66)) err('books', bk, null, 'books must be a non-empty array of book numbers 1-66');
    const rq = b.review?.questions ?? 10, rp = b.review?.pass ?? 8;
    if (!isInt(rq) || rq < 1 || !isInt(rp) || rp < 1 || rp > rq) err('review', bk, null, `review pass (${rp}) must be between 1 and questions (${rq})`);

    // Art.
    if (!isStr(b.art) || b.art === '') err('art-missing', bk, null, 'badge has no art key');
    else for (const size of BADGE_SIZES) if (!art.has(`${b.art}|${size}`)) err('art-size', bk, null, `art "${b.art}" has no ${size}px picture (a badge's picture needs both 720 and 160)`);

    // Groups.
    const groups = Array.isArray(b.groups) ? b.groups : [];
    const groupKeys = new Set();
    for (const g of groups) {
      if (!isStr(g?.key) || g.key.trim() === '') { err('key-empty', bk, null, 'a group key is empty'); continue; }
      if (groupKeys.has(g.key)) err('key-duplicate', bk, null, `duplicate group key "${g.key}"`);
      groupKeys.add(g.key);
    }

    // Sections.
    const sections = Array.isArray(b.sections) ? b.sections : [];
    if (sections.length === 0) err('no-sections', bk, null, 'badge has no sections');
    const sectionKeys = new Set();
    const byKey = new Map();
    const speakerNames = new Map(); // speaker -> Set(normalized names)
    for (const [lang, m] of Object.entries(b.people ?? {})) for (const [spk, name] of Object.entries(m ?? {})) {
      if (!speakerNames.has(spk)) speakerNames.set(spk, new Set());
      speakerNames.get(spk).add(String(name));
      void lang;
    }
    const usedSpeakers = new Set();

    const checkRange = (r, sk, what) => {
      if (!Array.isArray(r) || r.length !== 2 || !validVerseId(r[0]) || !validVerseId(r[1])) { err('range-invalid', bk, sk, `${what} range ${JSON.stringify(r)} is not [start, end] of valid verse ids`); return false; }
      if (r[1] < r[0]) { err('range-order', bk, sk, `${what} range ${r[0]}-${r[1]} ends before it starts`); return false; }
      if (bookOf(r[0]) !== bookOf(r[1])) { err('range-book', bk, sk, `${what} range ${r[0]}-${r[1]} crosses into another book`); return false; }
      if (Array.isArray(b.books) && !b.books.includes(bookOf(r[0]))) warn('range-outside-books', bk, sk, `${what} range ${r[0]}-${r[1]} is outside the badge's books ${JSON.stringify(b.books)}`);
      return true;
    };

    for (const s of sections) {
      const sk = s?.key;
      if (!isStr(sk) || sk.trim() === '') { err('key-empty', bk, null, 'a section key is empty'); continue; }
      if (sectionKeys.has(sk)) err('key-duplicate', bk, sk, 'duplicate section key');
      sectionKeys.add(sk); byKey.set(sk, s);
      if (!groupKeys.has(s.group)) err('group-unknown', bk, sk, `group "${s.group}" does not exist`);
      if (!Array.isArray(s.passages) || s.passages.length === 0) err('no-passage', bk, sk, 'section has no passage range');
      for (const [role, list] of [['passage', s.passages], ['reading', s.reading], ['key verse', s.keyVerses], ['no_blank', s.noBlank], ['no_place', s.noPlace], ['no_order', s.noOrder]]) {
        if (list != null && !Array.isArray(list)) { err('range-invalid', bk, sk, `${role} ranges must be an array`); continue; }
        for (const r of list ?? []) checkRange(r, sk, role);
      }
      const acts = Array.isArray(s.activities) ? s.activities : [];
      const kinds = acts.map((a) => (isStr(a) ? a : a?.kind));
      if (acts.length === 0) err('no-activity', bk, sk, 'section has no activity');
      for (const k of kinds) if (!isStr(k) || k.trim() === '') err('kind-invalid', bk, sk, `activity kind ${JSON.stringify(k)} must be a non-empty string`);
      const points = Array.isArray(s.points) ? s.points : [];
      const pointKeys = new Set();
      for (const p of points) {
        if (!isStr(p?.key) || p.key.trim() === '') { err('key-empty', bk, sk, 'a point key is empty'); continue; }
        if (pointKeys.has(p.key)) err('key-duplicate', bk, sk, `duplicate point key "${p.key}"`);
        pointKeys.add(p.key);
        checkRange(p.range, sk, `point "${p.key}"`);
      }
      if (kinds.includes('order') && points.length < 3) err('order-points', bk, sk, `activity "order" needs three or more points but the section has ${points.length}`);
      if (acts.length > 0 && !s.stepped && !kinds.some((k) => PLAYABLE_WITHOUT_WHO_SAID.has(k))) err('no-playable-fallback', bk, sk, 'section has no order, blanks or odd activity, so it is unplayable when who_said is unavailable');
      if (s.review != null) {
        const q = s.review.questions, p = s.review.pass;
        if (!isInt(q) || q < 1 || !isInt(p) || p < 0 || p > q) err('section-review', bk, sk, `section review pass (${p}) must be between 0 and questions (${q})`);
      }

      // Quotes.
      const quoteKeys = new Set();
      for (const q of s.quotes ?? []) {
        if (!isStr(q?.key) || q.key.trim() === '') { err('key-empty', bk, sk, 'a quote key is empty'); continue; }
        if (quoteKeys.has(q.key)) err('key-duplicate', bk, sk, `duplicate quote key "${q.key}"`);
        quoteKeys.add(q.key);
        if (!validVerseId(q.verse)) { err('range-invalid', bk, sk, `quote "${q.key}" verse ${q.verse} is not a valid verse id`); continue; }
        if (!isStr(q.speaker) || q.speaker === '') { err('key-empty', bk, sk, `quote "${q.key}" has no speaker`); continue; }
        usedSpeakers.add(q.speaker);
        for (const [abbr, text] of Object.entries(q.text ?? {})) {
          if (!isStr(text) || text.trim() === '') { err('quote-text-empty', bk, sk, `quote "${q.key}" text for ${abbr} is empty`); continue; }
          if (!uuids.has(abbr.toUpperCase())) err('bible-uuid', bk, sk, `quote "${q.key}": no module_uuid for Bible "${abbr}" (give --bible-uuid ${abbr}=<uuid> or --modules-dir with its module)`);
          if (s.stepped) continue; // a stepped section's quote wording was checked with its file (section-checks.mjs)
          const names = [q.speaker, ...(speakerNames.get(q.speaker) ?? [])];
          const nt = normWords(text);
          for (const n of names) if (normWords(n).trim() && nt.includes(normWords(n))) { err('quote-names-speaker', bk, sk, `quote "${q.key}" (${abbr}) names its speaker "${n}"`); break; }
          if (typeof options.verseText === 'function') {
            quoteChecked = true;
            const verse = options.verseText(abbr, q.verse);
            if (verse == null) err('quote-verse-missing', bk, sk, `quote "${q.key}": ${abbr} has no text for verse ${q.verse}`);
            else if (!normWords(verse).includes(nt)) err('quote-not-in-verse', bk, sk, `quote "${q.key}" (${abbr}) is not word for word in verse ${q.verse}`);
          } else if (!quoteSkipWarned) {
            quoteSkipWarned = true;
            warn('quote-check-skipped', bk, sk, 'no Bible text available: quote word-for-word check skipped');
          }
        }
      }
    }
    void quoteChecked;

    // The official version of the blanks needs a module_uuid.
    {
      const need = new Set(b.sections.filter((x) => x?.blanks).map((x) => String(x.blanks.abbr).toUpperCase()));
      for (const a of need) if (!uuids.has(a)) (options.devPartial ? warn : err)('bible-uuid', bk, null, `blanks: no module_uuid for Bible "${a}" (give --bible-uuid ${a}=<uuid> or --bibles with its module)${options.devPartial ? '; its blanks are left out' : ''}`);
    }

    // A catalog's forms and quotes name Bible versions: each needs a module_uuid.
    if (b.catalog) {
      const abbrs = new Set();
      for (const e of b.catalog.entries ?? []) for (const a of Object.keys(e.forms ?? {})) abbrs.add(a.toUpperCase());
      for (const q of b.catalog.quotes ?? []) for (const a of Object.keys(q.text ?? {})) abbrs.add(a.toUpperCase());
      for (const a of abbrs) if (!uuids.has(a)) (options.devPartial ? warn : err)('bible-uuid', bk, null, `catalog: no module_uuid for Bible "${a}" (give --bible-uuid ${a}=<uuid> or --bibles with its module)${options.devPartial ? '; its forms are left out' : ''}`);
    }

    // People strings that name nobody who speaks.
    if (!b.catalog) for (const spk of speakerNames.keys()) if (!usedSpeakers.has(spk)) warn('person-unused', bk, null, `person "${spk}" is named but has no quote`);
    for (const s of sections) for (const q of s?.quotes ?? []) if (isStr(q?.speaker) && !speakerNames.has(q.speaker)) warn('speaker-unnamed', bk, s.key, `quote "${q.key}" speaker "${q.speaker}" has no name in any language, so it is never used`);

    // After / requires.
    const locked = new Map(); // section -> Set(locked afters)
    for (const s of sections) {
      if (!isStr(s?.key)) continue;
      for (const a of s.after ?? []) {
        const ak = isStr(a) ? a : (a?.section ?? a?.key);
        const isLocked = isStr(a) ? false : !!a?.locked;
        if (!sectionKeys.has(ak)) { err('after-unknown', bk, s.key, `after "${ak}" is not a section of this badge`); continue; }
        if (ak === s.key) { err('after-self', bk, s.key, 'a section cannot come after itself'); continue; }
        if (isLocked) { if (!locked.has(s.key)) locked.set(s.key, new Set()); locked.get(s.key).add(ak); }
      }
    }
    // Cycle among locked rows.
    const cycleAt = findCycle(sections.map((s) => s?.key).filter(isStr), (k) => [...(locked.get(k) ?? [])]);
    if (cycleAt) err('after-cycle', bk, cycleAt.start, `locked "after" rows form a cycle: ${cycleAt.path.join(' -> ')}`);
    const reqs = Array.isArray(b.requires) ? b.requires : [];
    for (const r of reqs) if (!isStr(r) || r === '') err('key-empty', bk, null, 'a requires key is empty'); else if (r === bk) err('requires-self', bk, null, 'a badge cannot require itself');
    requiresGraph.set(bk, reqs.filter(isStr));

    // Levels.
    const levels = Array.isArray(b.levels) ? b.levels : [];
    const electiveSections = sections.filter((s) => isStr(s?.key) && !s.required);
    const requiredSections = sections.filter((s) => isStr(s?.key) && s.required);
    if (levels.length === 0) err('no-levels', bk, null, 'badge has no levels');
    let prev = 0;
    levels.forEach((l, i) => {
      if (l?.level !== i + 1) err('level-number', bk, null, `levels must run 1, 2, 3...; level at position ${i + 1} is ${JSON.stringify(l?.level)}`);
      if (!isInt(l?.electives) || l.electives < 0) { err('level-electives', bk, null, `level ${l?.level} electives must be a non-negative integer`); return; }
      if (l.electives < prev) err('level-decrease', bk, null, `level ${l.level} asks for ${l.electives} electives, fewer than level ${l.level - 1} (${prev})`);
      prev = Math.max(prev, l.electives);
      if (l.electives > electiveSections.length) err('level-too-many', bk, null, `level ${l.level} asks for ${l.electives} electives but the badge has only ${electiveSections.length} elective sections`);
      if (l.level === 1 && l.emblem) err('level1-emblem', bk, null, 'level 1 is the patch itself and cannot have an emblem');
      if (l.emblem) {
        const e = l.emblem;
        if (!isStr(e.art) || e.art === '' || typeof e.x !== 'number' || typeof e.y !== 'number') err('emblem-shape', bk, null, `level ${l.level} emblem needs art, x and y`);
        else if (!art.has(`${e.art}|${EMBLEM_SIZE}`)) err('art-size', bk, null, `level ${l.level} emblem art "${e.art}" has no ${EMBLEM_SIZE}px picture`);
      }
      if (l.review != null) {
        const { questions: q, pass: p } = l.review;
        if (!isInt(q) || q < 1 || !isInt(p) || p < 1 || p > q) err('review', bk, null, `level ${l.level} review pass (${p}) must be between 1 and questions (${q})`);
      }
      // Group minimums.
      const mins = l.groupMinimums ?? {};
      let sum = 0;
      for (const [g, m] of Object.entries(mins)) {
        if (!groupKeys.has(g)) { err('group-unknown', bk, null, `level ${l.level} group minimum names unknown group "${g}"`); continue; }
        if (!isInt(m) || m < 1) { err('group-minimum', bk, null, `level ${l.level} minimum for group "${g}" must be a positive integer`); continue; }
        sum += m;
        const have = electiveSections.filter((s) => s.group === g).length;
        if (have < m) err('group-too-few', bk, null, `level ${l.level} needs ${m} electives from group "${g}" but it has only ${have}`);
      }
      if (sum > l.electives) err('group-sum', bk, null, `level ${l.level} group minimums add up to ${sum}, more than its ${l.electives} electives`);

      // Review capacity. A stepped badge has stages instead (checked with its folder).
      if (b.stepped) return;
      const lq = l.review?.questions ?? rq;
      if (requiredSections.length > lq) err('review-cover', bk, requiredSections[lq]?.key, `level ${l.level} review of ${lq} questions cannot cover each of the ${requiredSections.length} required sections once`);
      const reqQ = requiredSections.reduce((n, s) => n + (s.review?.questions ?? 0), 0);
      const topElect = electiveSections.map((s) => s.review?.questions ?? 0).sort((a, c) => c - a).slice(0, l.electives);
      const worst = reqQ + topElect.reduce((n, x) => n + x, 0);
      if (worst > lq) {
        const culprit = [...sections].filter((s) => s?.review).sort((a, c) => c.review.questions - a.review.questions)[0];
        err('review-fit', bk, culprit?.key, `level ${l.level}: section review minimums of the largest sections that could be drawn together add up to ${worst} questions, more than the review's ${lq}`);
      }
    });
    if (!b.stepped) for (const s of sections) if (s?.review && isStr(s.key) && isInt(s.review.questions) && s.review.questions > rq) err('section-review-too-big', bk, s.key, `section review of ${s.review.questions} questions exceeds the badge review of ${rq}`);

    // Reachability under locked order.
    if (!cycleAt && locked.size > 0) checkReachability(b, sections, levels, locked, err, warn);

    // Emblem art key existence is covered above; verify every string-bearing item exists is implied by construction
    // (strings are generated from the structure), except people, handled as warnings.
  }

  // requires cycle across badges in this content (keys outside the content are fine: any installed module's badge).
  const reqCycle = findCycle([...requiresGraph.keys()], (k) => (requiresGraph.get(k) ?? []).filter((x) => requiresGraph.has(x)));
  if (reqCycle) err('requires-cycle', reqCycle.start, null, `requires form a cycle: ${reqCycle.path.join(' -> ')}`);

  return { errors, warnings };
}

function findCycle(nodes, next) {
  const state = new Map();
  const stack = [];
  const visit = (n) => {
    state.set(n, 1); stack.push(n);
    for (const m of next(n)) {
      if (state.get(m) === 1) return { start: m, path: [...stack.slice(stack.indexOf(m)), m] };
      if (!state.has(m)) { const r = visit(m); if (r) return r; }
    }
    state.set(n, 2); stack.pop();
    return null;
  };
  for (const n of nodes) if (!state.has(n)) { const r = visit(n); if (r) return r; }
  return null;
}

function checkReachability(b, sections, levels, locked, err, warn) {
  const bk = b.key;
  const keyed = sections.filter((s) => isStr(s?.key));
  const closure = new Map();
  const closureOf = (k) => {
    if (closure.has(k)) return closure.get(k);
    const out = new Set();
    closure.set(k, out);
    for (const a of locked.get(k) ?? []) { out.add(a); for (const x of closureOf(a)) out.add(x); }
    return out;
  };
  const required = keyed.filter((s) => s.required);
  const electives = keyed.filter((s) => !s.required);
  const forced = new Set();
  let forcedBy = null;
  for (const r of required) for (const a of closureOf(r.key)) { if (!forced.has(a)) forced.add(a); }
  const forcedElectives = electives.filter((s) => forced.has(s.key));
  for (const r of required) if ([...closureOf(r.key)].some((a) => electives.some((e) => e.key === a))) { forcedBy = r.key; break; }
  const free = electives.filter((s) => !forced.has(s.key));
  for (const l of levels) {
    if (!isInt(l?.electives) || l.electives > electives.length) continue;
    const need = l.electives - forcedElectives.length;
    if (need < 0) { err('locked-unreachable', bk, forcedBy, `level ${l.level} is unreachable: required sections wait (locked) on ${forcedElectives.length} electives, more than the level's ${l.electives}`); continue; }
    if (free.length > MAX_ENUMERATED_ELECTIVES) { warn('reachability-skipped', bk, null, 'too many electives to enumerate; locked reachability only partly checked'); continue; }
    const mins = Object.entries(l.groupMinimums ?? {}).filter(([, m]) => isInt(m));
    const freeDeps = free.map((s) => [...closureOf(s.key)].map((k) => free.findIndex((f) => f.key === k)).filter((i) => i >= 0));
    let ok = false;
    const n = free.length;
    for (let mask = 0; mask < (1 << n) && !ok; mask++) {
      let count = 0;
      for (let i = 0; i < n; i++) if (mask & (1 << i)) count++;
      if (count !== need) continue;
      let closed = true;
      for (let i = 0; i < n && closed; i++) if (mask & (1 << i)) for (const d of freeDeps[i]) if (!(mask & (1 << d))) { closed = false; break; }
      if (!closed) continue;
      if (mins.every(([g, m]) => forcedElectives.filter((s) => s.group === g).length + free.filter((s, i) => (mask & (1 << i)) && s.group === g).length >= m)) ok = true;
    }
    if (!ok) {
      const lockedKeys = [...locked.keys()];
      err('locked-unreachable', bk, lockedKeys[0] ?? null, `level ${l.level} is unreachable: locked "after" order leaves no valid choice of ${l.electives} electives (sections waiting on others: ${lockedKeys.join(', ')})`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------------------------

/** Expands `-- @include <path>` lines the same way packages/core/src/Data/Schema/loadSchemaSql.ts does. */
export function loadSchemaSql(file = SCHEMA_PATH, depth = 0) {
  if (depth > 8) throw new Error(`schema include depth exceeded at ${file}`);
  const dir = dirname(file);
  return readFileSync(file, 'utf8').replace(/^[ \t]*--[ \t]*@include[ \t]+(\S+)[ \t]*$/gmu, (_m, p) => loadSchemaSql(resolve(dir, p), depth + 1));
}

/** Rows of one stepped section: connected ranges, steps (with titles of "know" steps), the list, questions and their words. */
function writeSteps(bk, s, st) {
  const d = s.step;
  (d.connected ?? []).forEach((c, i) => st.insRange.run(bk, s.key, 'connected', i, c.range[0], c.range[1]));
  d.steps.forEach((step, i) => {
    st.insStep.run(bk, s.key, step.key, step.stage, i + 1, step.stage === 'know' ? JSON.stringify(step.range) : null, step.recipe ?? null, step.was ? JSON.stringify(step.was) : null);
    if (step.stage === 'know') st.insString.run(bk, d.lang, 'step', `${s.key}/${step.key}`, 'title', step.title);
  });
  const groups = d.list?.groups ?? [];
  const partOf = new Map(groups.flatMap((g) => g.items.map((k) => [k, g.key])));
  for (const g of groups) st.insString.run(bk, d.lang, 'part', `${s.key}/${g.key}`, 'title', g.title);
  (d.list?.items ?? []).forEach((it, i) => {
    st.insItem.run(bk, s.key, it.key, i + 1, it.verses[0], it.verses[1], it.unordered ? 1 : 0, partOf.get(it.key) ?? null);
    st.insString.run(bk, d.lang, 'item', `${s.key}/${it.key}`, 'title', it.text);
  });
  (d.topics ?? []).forEach((t, i) => {
    // The app takes any verse of the passage as a wrong choice that is in neither list, so all but the chosen ones go into `also`.
    const offered = new Set([...t.verses, ...t.wrong]);
    st.insTopic.run(bk, s.key, t.key, i + 1, JSON.stringify(t.verses), JSON.stringify(s.passageIds ? s.passageIds.filter((id) => !offered.has(id)) : (t.also ?? [])));
    st.insString.run(bk, d.lang, 'topic', `${s.key}/${t.key}`, 'title', t.text);
    for (const v of t.verses) st.insString.run(bk, d.lang, 'topic', `${s.key}/${t.key}/${v}`, 'why', t.why[v]);
  });
  d.questions.forEach((q, i) => {
    const data = { verses: q.verses };
    if (q.show) data.show = q.show;
    if (q.explain) data.explain = true;
    if (q.kind === 'truefalse') data.answer = q.answer;
    if (q.kind === 'sequence') { data.itemVerses = q.items.map((x) => x.verses); if (q.time) data.time = true; }
    st.insQuestion.run(bk, s.key, q.id, q.step, q.kind, q.tier, i + 1, q.spare ? 1 : 0, JSON.stringify(data));
    const body = {};
    if (q.kind === 'truefalse') body.say = q.say; else if (q.kind !== 'match') body.ask = q.ask;
    if (q.kind === 'choice') { body.right = q.right; body.wrong = q.wrong; if (q.typed) body.typed = q.typed; }
    if (q.kind === 'sequence') body.items = q.items.map((x) => x.text);
    if (q.kind === 'match') { body.pairs = q.pairs; if (q.ask) body.ask = q.ask; }
    body.why = q.why ?? '';
    st.insQuestionText.run(bk, s.key, q.id, d.lang, JSON.stringify(body));
  });
  // A classification is a row of its own kind: readers that do not know it skip it.
  (d.sorts ?? []).forEach((c, i) => {
    const cards = c.bins.flatMap((b) => b.items.map((x) => ({ ...x, in: b.key })));
    const data = { verses: cards.flatMap((x) => x.verses), sort: { bins: c.bins.map((b) => b.key), items: cards.map((x) => ({ key: x.key, in: x.in, verses: x.verses })) } };
    st.insQuestion.run(bk, s.key, c.key, c.step, 'sort', 1, d.questions.length + i + 1, 0, JSON.stringify(data));
    st.insQuestionText.run(bk, s.key, c.key, d.lang, JSON.stringify({
      ask: c.ask, bins: Object.fromEntries(c.bins.map((b) => [b.key, b.title])), cards: Object.fromEntries(cards.filter((x) => x.text).map((x) => [x.key, x.text])), why: '',
    }));
  });
}

/** The official version of each language that has blanks in this badge (the first of a language is the one used). */
function writeBlankBibles(bk, b, uuids, insBlankBible) {
  const used = new Set(b.sections.filter((s) => s.blanks).map((s) => s.blanks.abbr.toUpperCase()));
  let n = 0;
  for (const [lang, abbr] of Object.entries(b.blankBibles ?? {})) {
    const uuid = uuids.get(String(abbr).toUpperCase());
    if (uuid && used.has(String(abbr).toUpperCase())) insBlankBible.run(bk, lang, n++, uuid, abbr);
  }
}

/** The rows of a section's blanks file and hand-made slips: one per verse with marks or slips. */
function writeBlanks(bk, s, uuid, insBlank) {
  const { verses, slips } = s.blanks;
  const ids = [...new Set([...Object.keys(verses), ...Object.keys(slips)].map(Number))].sort((a, b) => a - b);
  for (const id of ids) insBlank.run(bk, s.key, uuid, id, JSON.stringify(verses[id] ?? []), slips[id] ? JSON.stringify(slips[id]) : null);
}

/** The catalog of a badge: entries, their forms per Bible module, and the quotes with their spoken words. */
function writeCatalog(bk, catalog, uuids, st) {
  const all = [...(catalog.entries ?? []), ...(catalog.numbers ?? [])];
  for (const e of all) {
    const data = {};
    for (const k of ['also', 'same', 'kin', 'quiet', 'value']) if (e[k] !== undefined) data[k] = e[k];
    st.insEntry.run(bk, e.key, e.type, e.group, JSON.stringify(data), JSON.stringify(e.verses ?? []));
    for (const [abbr, forms] of Object.entries(e.forms ?? {})) {
      const uuid = uuids.get(abbr.toUpperCase());
      if (uuid && forms.length) st.insForm.run(bk, e.key, uuid, JSON.stringify(forms));
    }
  }
  for (const q of catalog.quotes ?? []) {
    st.insQuote.run(bk, '', q.key, q.verse, q.speaker, 0);
    for (const [abbr, text] of Object.entries(q.text ?? {})) { const uuid = uuids.get(abbr.toUpperCase()); if (uuid) st.insQuoteText.run(bk, '', q.key, uuid, text); }
  }
}

function writeDb(content, art, tmpPath, info, bibleUuids) {
  const db = openDb(tmpPath);
  try {
    db.pragma('journal_mode = DELETE');
    db.exec(loadSchemaSql());
    const sha = createHash('sha256').digest('hex'); // the explore content map has no shapes: the digest of nothing
    db.prepare(`INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, content_version, content_sha256, language_code, license_spdx)
                VALUES (1, ?, 'explore', ?, ?, 'explore-module', ?, ?, 'en', ?)`)
      .run(info.uuid, info.abbreviation, info.fullName, info.contentVersion, sha, info.license ?? null);
    const uuids = new Map(Object.entries(bibleUuids).map(([k, v]) => [k.toUpperCase(), v]));
    const usedArt = new Set();
    const insArt = db.prepare('INSERT INTO explore_art (art_key, size, mime, data) VALUES (?, ?, ?, ?)');
    const addArt = (key, size) => {
      const id = `${key}|${size}`;
      if (usedArt.has(id)) return;
      usedArt.add(id);
      const a = art.get(id);
      insArt.run(a.artKey, a.size, a.mime, a.data);
    };
    const insBadge = db.prepare('INSERT INTO explore_badge (badge_key, version, sort_order, books, difficulty, art_key, review_questions, review_pass, review_status, reviewed_by, options) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    const insBlankBible = db.prepare('INSERT INTO explore_blank_bible (badge_key, lang, sort_order, bible_uuid, abbreviation) VALUES (?,?,?,?,?)');
    const insBlank = db.prepare('INSERT INTO explore_blank (badge_key, section_key, bible_uuid, verse_id, marks, slips) VALUES (?,?,?,?,?,?)');
    const insTopic = db.prepare('INSERT INTO explore_topic (badge_key, section_key, topic_key, sort_order, verses, also) VALUES (?,?,?,?,?,?)');
    const insReq = db.prepare('INSERT INTO explore_requires (badge_key, requires_key) VALUES (?,?)');
    const insGroup = db.prepare('INSERT INTO explore_group (badge_key, group_key, sort_order) VALUES (?,?,?)');
    const insSection = db.prepare('INSERT INTO explore_section (badge_key, section_key, group_key, sort_order, required, review_questions, review_pass, minutes, review_minutes, revision, list_type) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    const insAfter = db.prepare('INSERT INTO explore_after (badge_key, section_key, after_key, locked) VALUES (?,?,?,?)');
    const insRange = db.prepare('INSERT INTO explore_range (badge_key, section_key, role, sort_order, verse_start, verse_end) VALUES (?,?,?,?,?,?)');
    const insPoint = db.prepare('INSERT INTO explore_point (badge_key, section_key, point_key, sort_order, verse_start, verse_end) VALUES (?,?,?,?,?,?)');
    const insQuote = db.prepare('INSERT INTO explore_quote (badge_key, section_key, quote_key, verse_id, speaker_key, whole) VALUES (?,?,?,?,?,?)');
    const insQuoteText = db.prepare('INSERT INTO explore_quote_text (badge_key, section_key, quote_key, bible_uuid, text) VALUES (?,?,?,?,?)');
    const insAct = db.prepare('INSERT INTO explore_activity (badge_key, section_key, activity_key, kind, sort_order, options) VALUES (?,?,?,?,?,?)');
    const insLevel = db.prepare('INSERT INTO explore_level (badge_key, level, electives, review_questions, review_pass, emblem_art_key, emblem_x, emblem_y) VALUES (?,?,?,?,?,?,?,?)');
    const insLevelGroup = db.prepare('INSERT INTO explore_level_group (badge_key, level, group_key, minimum) VALUES (?,?,?,?)');
    const insStep = db.prepare('INSERT INTO explore_step (badge_key, section_key, step_key, stage, sort_order, ranges, recipe, was) VALUES (?,?,?,?,?,?,?,?)');
    const insItem = db.prepare('INSERT INTO explore_item (badge_key, section_key, item_key, sort_order, verse_start, verse_end, unordered, part_key) VALUES (?,?,?,?,?,?,?,?)');
    const insEntry = db.prepare('INSERT INTO explore_entry (badge_key, entry_key, type, group_key, data, verses) VALUES (?,?,?,?,?,?)');
    const insForm = db.prepare('INSERT INTO explore_entry_form (badge_key, entry_key, bible_uuid, forms) VALUES (?,?,?,?)');
    const insQuestion = db.prepare('INSERT INTO explore_question (badge_key, section_key, question_key, step_key, kind, tier, sort_order, spare, data) VALUES (?,?,?,?,?,?,?,?,?)');
    const insQuestionText = db.prepare('INSERT INTO explore_question_text (badge_key, section_key, question_key, lang, body) VALUES (?,?,?,?,?)');
    const insStage = db.prepare('INSERT INTO explore_review_stage (badge_key, level, stage, minutes, mix, help, needs_reviews, gap_days) VALUES (?,?,?,?,?,?,?,?)');
    const insString = db.prepare('INSERT INTO explore_string (badge_key, lang, scope, item, field, text) VALUES (?,?,?,?,?,?)');
    const str = (bk, scope, item, field, map) => { for (const [lang, text] of Object.entries(map ?? {})) if (isStr(text) && text !== '') insString.run(bk, lang, scope, item, field, text); };

    db.transaction(() => {
      content.badges.forEach((b, bi) => {
        const bk = b.key;
        addArt(b.art, 720); addArt(b.art, 160);
        insBadge.run(bk, b.version, bi, JSON.stringify(b.books), b.difficulty ?? null, b.art, b.review?.questions ?? 10, b.review?.pass ?? 8, b.reviewStatus ?? 'unreviewed', b.reviewedBy ?? null, b.slips ? JSON.stringify({ slips: { single: b.slips.single, words: b.slips.words } }) : null);
        writeBlankBibles(bk, b, uuids, insBlankBible);
        for (const r of b.requires ?? []) insReq.run(bk, r);
        str(bk, 'badge', '', 'title', b.title); str(bk, 'badge', '', 'summary', b.summary);
        (b.groups ?? []).forEach((g, gi) => { insGroup.run(bk, g.key, gi); str(bk, 'group', g.key, 'title', g.title); str(bk, 'group', g.key, 'summary', g.summary); });
        for (const [lang, m] of Object.entries(b.people ?? {})) for (const [spk, name] of Object.entries(m)) insString.run(bk, lang, 'person', spk, 'title', name);
        b.sections.forEach((s, si) => {
          const sd = s.step;
          insSection.run(bk, s.key, s.group, si, s.required ? 1 : 0, s.review?.questions ?? null, s.review?.pass ?? null,
            sd ? (s.minutes ?? null) : null, sd ? (s.reviewMinutes ?? reviewMinutesFor(s.minutes ?? 0)) : null, sd ? sd.revision : 1, sd?.list?.type ?? null);
          str(bk, 'section', s.key, 'title', s.title); str(bk, 'section', s.key, 'summary', s.summary);
        });
        for (const s of b.sections) {
          for (const [role, list] of [['passage', s.passages], ['reading', s.reading], ['key', s.keyVerses], ['no_blank', s.noBlank], ['no_place', s.noPlace], ['no_order', s.noOrder]])
            (list ?? []).forEach((r, i) => insRange.run(bk, s.key, role, i, r[0], r[1]));
          (s.points ?? []).forEach((p, i) => { insPoint.run(bk, s.key, p.key, i, p.range[0], p.range[1]); str(bk, 'point', `${s.key}/${p.key}`, 'title', p.title); });
          const seen = new Map();
          (s.activities ?? []).forEach((a, i) => {
            const kind = isStr(a) ? a : a.kind;
            const n = (seen.get(kind) ?? 0) + 1; seen.set(kind, n);
            const options = !isStr(a) && a.options ? JSON.stringify(a.options) : null;
            insAct.run(bk, s.key, n === 1 ? kind : `${kind}-${n}`, kind, i, options);
          });
          for (const a of s.after ?? []) insAfter.run(bk, s.key, isStr(a) ? a : (a.section ?? a.key), isStr(a) ? 0 : (a.locked ? 1 : 0));
          if (s.step) writeSteps(bk, s, { insRange, insStep, insItem, insQuestion, insQuestionText, insString, insTopic });
          if (s.blanks && uuids.has(s.blanks.abbr.toUpperCase())) writeBlanks(bk, s, uuids.get(s.blanks.abbr.toUpperCase()), insBlank);
          for (const q of s.quotes ?? []) {
            insQuote.run(bk, s.key, q.key, q.verse, q.speaker, q.whole ? 1 : 0);
            for (const [abbr, text] of Object.entries(q.text ?? {})) insQuoteText.run(bk, s.key, q.key, uuids.get(abbr.toUpperCase()), text);
          }
        }
        if (b.catalog) writeCatalog(bk, b.catalog, uuids, { insEntry, insForm, insQuote, insQuoteText });
        for (const l of b.levels) {
          if (l.emblem) addArt(l.emblem.art, EMBLEM_SIZE);
          insLevel.run(bk, l.level, l.electives, l.review?.questions ?? null, l.review?.pass ?? null, l.emblem?.art ?? null, l.emblem?.x ?? null, l.emblem?.y ?? null);
          for (const [g, m] of Object.entries(l.groupMinimums ?? {})) insLevelGroup.run(bk, l.level, g, m);
          (l.stages ?? []).forEach((st, i) => insStage.run(bk, l.level, st.stage ?? i + 1, st.minutes, st.mix, st.help, st.needsReviews, st.gapDays));
          str(bk, 'level', String(l.level), 'title', l.title); str(bk, 'level', String(l.level), 'summary', l.summary);
        }
      });
    })();
    const fk = db.pragma('foreign_key_check');
    if (fk.length) throw new Error(`foreign key check failed: ${JSON.stringify(fk)}`);
    db.exec('VACUUM');
  } finally { db.close(); }
}

/**
 * Builds the module. options:
 *   content (object) | contentPath (a JSON file: the older single-file format, or a folder with badges.json and
 *   sections/: the stepped format) | folder ({ badges, sections: [{ file, data }] }, in memory), artDir | art (Map), out,
 *   modulesDir (the Bible dbs: uuids and text), checkBibles (the versions whose text the section rules check against;
 *   default KJV, BSB, ASV, those found), bibleUuids {ABBR: uuid},
 *   verseText(abbr, verseId) and versesOf(abbr, start, end) (optional; default to reading Bible dbs in modulesDir),
 *   abbreviation, uuid, fullName, contentVersion, license,
 *   limits (overrides for the section rules, see section-checks.mjs), devPartial (folders only),
 *   makers (from make-check.mjs loadMakers(); the rule that needs them is skipped with a note when absent), skipMakeCheck, seeds.
 * Returns `{out, warnings, counts, notes, sizes}`. Throws ExploreBuildError (and writes nothing) if any check fails.
 */
export function buildExplore(options) {
  const dirPath = options.contentPath && !options.content && !options.folder && existsSync(options.contentPath) && statSync(options.contentPath).isDirectory() ? options.contentPath : null;
  const stepped = !!(options.folder || dirPath);
  if (options.devPartial && !stepped) throw new ExploreBuildError([{ code: 'dev-partial', badge: null, section: null, message: '--dev-partial applies to a content folder (badges.json and sections/) only' }]);
  const art = options.art ?? readArtDir(options.artDir);
  const scanned = scanBibleModules(options.modulesDir);
  const bibleUuids = { ...Object.fromEntries([...scanned].map(([k, v]) => [k, v.uuid])), ...(options.bibleUuids ?? {}) };
  let verseText = options.verseText, versesOf = options.versesOf, abbrs = options.bibles;
  let closer = null;
  if (!verseText && scanned.size > 0) { const p = bibleDirVerseText(scanned); verseText = p.verseText; versesOf ??= p.versesOf; abbrs ??= (options.checkBibles ?? ['KJV', 'BSB', 'ASV']).map((a) => a.toUpperCase()).filter((a) => p.abbrs.includes(a)); closer = p.close; }
  let content, result, notes = [], sizes = [];
  try {
    if (stepped) {
      const folder = options.folder ?? readContentDir(dirPath);
      const asm = assembleFolder(folder, { versesOf, bibles: abbrs, limits: options.limits, devPartial: options.devPartial, makers: options.skipMakeCheck ? undefined : options.makers, skipMakeCheck: options.skipMakeCheck, seeds: options.seeds });
      if (options.skipMakeCheck) asm.notes.push('The make check was skipped on purpose (--skip-make-check): not for release.');
      content = asm.content; notes = asm.notes; sizes = asm.sizes;
      result = content.badges.length ? checkContent(content, { art, verseText, bibleUuids, devPartial: options.devPartial }) : { errors: [], warnings: [] };
      result.errors.unshift(...asm.errors);
      result.warnings.unshift(...asm.warnings);
    } else {
      content = options.content ?? JSON.parse(readFileSync(options.contentPath, 'utf8'));
      result = checkContent(content, { art, verseText, bibleUuids });
    }
  } finally { closer?.(); }
  if (result.errors.length) throw new ExploreBuildError(result.errors);

  const out = resolve(options.out);
  mkdirSync(dirname(out), { recursive: true });
  const tmp = `${out}.tmp-${process.pid}`;
  rmSync(tmp, { force: true });
  const partial = !!options.devPartial;
  try {
    writeDb(content, art, tmp, {
      uuid: options.uuid ?? randomUUID(), abbreviation: options.abbreviation ?? 'EXPLORE', fullName: options.fullName ?? 'Explore',
      contentVersion: `${options.contentVersion ?? content.contentVersion ?? '1'}${partial ? '-partial' : ''}`, license: options.license,
    }, bibleUuids);
    rmSync(out, { force: true });
    renameSync(tmp, out);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  const db = openDb(out, { readonly: true });
  const count = (t) => db.prepare(`SELECT count(*) FROM ${t}`).pluck().get();
  const counts = Object.fromEntries(['explore_badge', 'explore_section', 'explore_activity', 'explore_range', 'explore_point', 'explore_quote', 'explore_quote_text', 'explore_string', 'explore_art', 'explore_step', 'explore_item', 'explore_entry', 'explore_entry_form', 'explore_question', 'explore_question_text', 'explore_review_stage', 'explore_blank_bible', 'explore_blank', 'explore_topic'].map((t) => [t, count(t)]));
  db.close();
  return { out, warnings: result.warnings, counts, notes, sizes };
}

// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const o = { bibleUuids: {} };
  const flags = { '--content': 'contentPath', '--art': 'artDir', '--out': 'out', '--modules-dir': 'modulesDir', '--abbreviation': 'abbreviation', '--uuid': 'uuid', '--content-version': 'contentVersion', '--license': 'license', '--full-name': 'fullName', '--bibles': 'modulesDir', '--limits': 'limitsArg', '--check-bibles': 'checkBiblesArg', '--makers': 'makersPath', '--seeds': 'seeds' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dev-partial') o.devPartial = true;
    else if (a === '--skip-make-check') o.skipMakeCheck = true;
    else if (a === '--bible-uuid') { const [abbr, uuid] = String(argv[++i] ?? '').split('='); if (!abbr || !uuid) throw new Error('--bible-uuid expects ABBR=uuid'); o.bibleUuids[abbr] = uuid; }
    else if (flags[a]) o[flags[a]] = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  if (o.checkBiblesArg) { o.checkBibles = o.checkBiblesArg.split(','); delete o.checkBiblesArg; }
  if (o.limitsArg) { o.limits = JSON.parse(o.limitsArg.trim().startsWith('{') ? o.limitsArg : readFileSync(o.limitsArg, 'utf8')); delete o.limitsArg; }
  if (o.seeds) o.seeds = Number(o.seeds);
  for (const r of ['contentPath', 'out']) if (!o[r]) throw new Error(`missing --${r === 'contentPath' ? 'content' : r}`);
  return o;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (!existsSync(opts.contentPath)) throw new Error(`content not found: ${opts.contentPath}`);
    if (!opts.skipMakeCheck) opts.makers = await loadMakers({ path: opts.makersPath });
    const res = buildExplore(opts);
    for (const n of res.notes) console.warn(`note: ${n}`);
    for (const w of res.warnings) console.warn(`warning: ${w.message}`);
    for (const z of res.sizes) console.log(`size: ${z}`);
    console.log(`built ${res.out}: ${JSON.stringify(res.counts)}`);
  } catch (e) {
    if (e instanceof ExploreBuildError) { console.error(`${e.errors.length} problem(s), nothing written:`); for (const x of e.errors) console.error(`  error: ${x.message}`); }
    else console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
