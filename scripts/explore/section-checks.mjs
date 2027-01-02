// The content rules for Explore section files (format "explore-section/5") and catalogs ("explore-catalog/1"),
// see content-format.md and design-content.md section 6.
//
// One module, used by the module builder (build-explore.mjs), the standalone checker (validate-section.mjs) and
// the tests. It reads no files and opens no databases: Bible text comes from a provider the caller passes in, so it
// works with any SQLite binding. Its rules are those of round2/validate-content.mjs, which stays a standalone
// copy; scripts/explore/make-check.mjs adds the rules that need the question makers.
//
//   checkSection(data, { fileName?, versesOf?, bibles?, meta?, limits?, blanks?, blankBible? })
//                                                                  -> { errors, warnings, lines, stats, blanks }
//   checkCatalog(data, { fileName?, versesOf?, bibles?, limits? })        -> { errors, warnings, lines, stats }
//
//   versesOf  (abbr, start, end) -> [{ id, text }] in verse order, for the Bible versions in `bibles`.
//             Without it the rules that need verse text are skipped (see the note in `lines`).
//   bibles    abbreviations the provider can answer, e.g. ['KJV', 'BSB', 'ASV']. Default ['KJV']. KJV is needed.
//   meta      the section's entry in badges.json: `passages` must equal it; `steps` is the planned step count;
//             `minutes` (65 or more = a long section) and `required` set limits.
//   limits    overrides of DEFAULT_LIMITS (shallow; `MAX` merges key by key).
//   blanks    the text of the section's blanks file; null = it was looked for and is missing (a warning); absent = not looked for.
//   blankBible the official Bible version the blanks and slips are in (default KJV); its text must be given by `versesOf`.
//   `blanks` of the result: { verses: { id: [[at, word, weight]] }, slips: { id: [at] } }, what the builder writes.
//
// Every message is `<where>: <what>`.

import { SLIP_NO_END, bare, flat, markRows, parseBlanks, parseSlips, slipEnd, tokensOf } from './blanks.mjs';

export const STAGES = ['outline', 'know', 'connect', 'verses', 'check'];
/** Lists longer than this are read in parts: they need `groups`. */
export const GROUPS_FROM = 9;
export const ENTRY_TYPES = ['person', 'place', 'people', 'thing'];

const BOOKS = ('Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|1 Samuel|2 Samuel|1 Kings|2 Kings|1 Chronicles|2 Chronicles|Ezra|Nehemiah|Esther|Job|Psalms|Proverbs|Ecclesiastes|Song of Solomon|'
  + 'Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|Obadiah|Jonah|Micah|Nahum|Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|John|Acts|Romans|1 Corinthians|2 Corinthians|Galatians|'
  + 'Ephesians|Philippians|Colossians|1 Thessalonians|2 Thessalonians|1 Timothy|2 Timothy|Titus|Philemon|Hebrews|James|1 Peter|2 Peter|1 John|2 John|3 John|Jude|Revelation').split('|');

export const DEFAULT_LIMITS = {
  MAX: { ask: 120, right: 40, wrong: 40, why: 120, item: 60, title: 40, summary: 140, showVerses: 6 },
  LIST_MIN: 6,
  GROUP_MIN: 4,
  LONGEST_SHARE: 0.45,
  TOPIC_TEXT: 80,
  TOPIC_WRONG: 4,
  MATCH_LEFT: 30,
  MATCH_RIGHT: 60,
};

// ---------------------------------------------------------------------------------------------------------------
// Words, as in round2/lib/common.mjs
// ---------------------------------------------------------------------------------------------------------------

export const fold = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, "'");
export const words = (s) => fold(s).replace(/'/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const STOP = new Set(`between thus whatsoever whosoever upward also all after again among any because been behold being cannot every furthermore however indeed many much neither now thereby therefore thereof therein though until while wherefore wherein whereof whether within without yes a an and are art as at be been before but by did do does doth even every for forth from go had has hast hath have he her here him himself his how i in into is it its let like may me mine more my neither no nor not now o of off on one only or our out over own saith saying said say shall shalt she so spake spoke such than that the thee their them then there thereof these they thine thing things this those thou through thy to unto up upon us very was we were what when where which who whom whose whoso why will with ye yea yet you your`.split(' '));
export const content = (s) => words(s).filter((w) => !STOP.has(w));
/** A crude stem, enough to tell that "creates", "created" and "creating" are one word. */
export const stem = (w) => { let x = w.length > 4 ? w.replace(/(ing|eth|est|ed|es|s)$/, '') : w; if (x.length > 3) x = x.replace(/e$/, ''); return x; };
export const stems = (s) => new Set(content(s).map(stem));
export const jaccard = (a, b) => { a = new Set(a); b = new Set(b); if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
export const ref = (id) => `${Math.floor(id / 1000) % 1000}:${id % 1000}`;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[’']/g, "[’']").replace(/ /g, '\\s+').replace(/-/g, '[-\u2010-\u2014]');
const reCache = new Map();
/** Where a form stands in a text, as a whole word. Names match capitals; other words do not. */
export function find(text, form, proper) {
  const k = `${proper}|${form}`;
  let re = reCache.get(k);
  if (!re) reCache.set(k, (re = new RegExp(`(?<![\\p{L}\\p{N}]|[\\p{L}][-\u2010-\u2013])${esc(form)}(?![\\p{L}\\p{N}]|[-\u2010-\u2013]\\p{L})`, proper ? 'gu' : 'giu')));
  return [...text.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }));
}
/** The forms of an entry in one version (a version the catalog has no forms for has none). */
export const formsFor = (e, abbr) => e.forms?.[abbr] ?? [];
/** Where an entry stands in a verse text of one version. */
export function hits(e, text, abbr) {
  const proper = e.type !== 'thing';
  const out = [];
  for (const f of [...formsFor(e, abbr)].sort((a, b) => b.length - a.length)) for (const h of find(text, f, proper)) if (!out.some((o) => h.start < o.end && o.start < h.end)) out.push(h);
  return out.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------------------------------------------

function toolkit(versesOf, have) {
  const errors = [], warnings = [];
  const err = (w, m) => errors.push(`${w}: ${m}`), warn = (w, m) => warnings.push(`${w}: ${m}`);
  const hasText = have.includes('KJV');
  const kjv = (a, z) => (hasText ? versesOf('KJV', a, z) : []);
  const inside = (r, set) => set.some(([a, z]) => r[0] >= a && r[1] <= z);
  const range = (r, w) => {
    if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isInteger)) { err(w, `${JSON.stringify(r)} is not [start, end]`); return false; }
    if (r[1] < r[0]) { err(w, 'range ends before it starts'); return false; }
    if (Math.floor(r[0] / 1e6) !== Math.floor(r[1] / 1e6)) { err(w, 'range crosses into another book'); return false; }
    if (hasText) for (const id of r) if (id % 1000 !== 999 && !kjv(id, id).length) { err(w, `${ref(id)} does not exist in the KJV`); return false; }
    return true;
  };
  // A little over the limit still fits (two lines on a small phone), so it is only a warning.
  const text = (v, max, w, what, refs = false) => {
    if (typeof v !== 'string' || !v.trim()) { err(w, `${what} is empty`); return; }
    if (v !== v.trim() || /\s\s/.test(v)) err(w, `${what} has stray spaces`);
    if (v.length > max) (v.length > (max === 40 ? 64 : max * 1.25) ? err : warn)(w, `${what} is ${v.length} characters; the limit is ${max}`);
    if (!refs && /\b\d{1,3}\s?:\s?\d{1,3}\b/.test(v)) err(w, `${what} gives a chapter and verse`);
    if (/\b(KJV|BSB|ASV|NIV|ESV|King James)\b/.test(v)) err(w, `${what} names a Bible version`);
    if (/['"]/.test(v)) warn(w, `${what} uses a straight quote`);
    if (/\b(favour|honour|labour|neighbour|saviour|colour|centre|judgement|travell)/i.test(v)) warn(w, `${what} is not in American spelling`);
  };
  /** References of a text ("Genesis 2:18", "1 John 3:12-15") that the KJV does not have; a chapter and verse without a book is one too. */
  const badRefs = (v) => [...v.matchAll(/((?:[123] )?\p{Lu}\p{L}+(?: of \p{Lu}\p{L}+)?)?\s?\b(\d{1,3}):(\d{1,3})(?:-(\d{1,3}))?/gu)].filter(([, book, c, a, z]) => {
    const n = BOOKS.indexOf(book === 'Psalm' ? 'Psalms' : book) + 1;
    return !n || (hasText && [a, z ?? a].some((x) => !kjv(n * 1e6 + +c * 1000 + +x, n * 1e6 + +c * 1000 + +x).length));
  }).map((m) => m[0].trim());
  return { errors, warnings, err, warn, hasText, kjv, inside, range, text, badRefs };
}

const mergeLimits = (o = {}) => ({ ...DEFAULT_LIMITS, ...o, MAX: { ...DEFAULT_LIMITS.MAX, ...(o.MAX ?? {}) } });

export function checkSection(d, opts = {}) {
  const { fileName, versesOf: provider, meta } = opts;
  const L = mergeLimits(opts.limits);
  const have = provider ? (opts.bibles ?? ['KJV']).map((a) => String(a).toUpperCase()) : [];
  const versesOf = (abbr, a, z) => provider(abbr, a, z) ?? [];
  const { errors, warnings, err, warn, hasText, kjv, inside, range, text, badRefs } = toolkit(versesOf, have);
  const { MAX } = L;
  const stats = { textChecked: hasText };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { errors: ['file: not a JSON object'], warnings, lines: [], stats };

  // ---- head ----
  if (d.format !== 'explore-section/5') err('file', `format is ${JSON.stringify(d.format)}, not "explore-section/5"`);
  for (const k of ['badge', 'section', 'title', 'lang']) if (typeof d[k] !== 'string' || !d[k].trim()) err('file', `"${k}" is missing`);
  if (!/^[a-z0-9-]+$/.test(d.section ?? '')) err('file', 'section key may hold only a-z, 0-9 and "-"');
  if (!/^[a-z0-9.-]+$/.test(d.badge ?? '')) err('file', 'badge key may hold only a-z, 0-9, "." and "-"');
  if (fileName !== undefined) {
    const wantName = `${String(d.badge).replace(/^kth\./, '')}.${d.section}.json`;
    if (fileName !== wantName) err('file', `name should be ${wantName}`);
  }
  if (!Number.isInteger(d.revision) || d.revision < 1) err('file', 'revision must be 1 or more');
  if (meta && JSON.stringify(d.passages) !== JSON.stringify(meta.passages)) err('passages', 'differ from badges.json');
  text(d.title, MAX.title, 'title', 'title');
  if (d.summary) text(d.summary, MAX.summary, 'summary', 'summary');
  const pass = Array.isArray(d.passages) ? d.passages.filter((r) => range(r, 'passages')) : [];
  if (!Array.isArray(d.passages) || !d.passages.length) err('passages', 'needs at least one range');
  const conn = (d.connected ?? []).map((c, i) => (range(c?.range, `connected ${i + 1}`), c?.range)).filter(Boolean);
  for (const role of ['keyVerses', 'noBlank', 'noPlace', 'noOrder', 'reading']) for (const r of d[role] ?? []) if (range(r, role) && !inside(r, pass)) err(role, `${ref(r[0])} lies outside the passage`);
  const key = (d.keyVerses ?? []).flatMap((r) => (Array.isArray(r) && r.every(Number.isInteger) ? kjv(r[0], r[1]) : []));
  if (hasText) {
    if (key.length < 3 || key.length > 9) warn('keyVerses', `${key.length} verses; 3 to 6 are wanted`);
    if (!key.some((v) => words(v.text).length <= 25)) warn('keyVerses', 'none has 25 words or fewer');
  }

  // ---- steps ----
  const steps = Array.isArray(d.steps) ? d.steps : [];
  const keys = new Set(), know = steps.filter((s) => s?.stage === 'know');
  let last = 0;
  for (const s of steps) {
    const w = `step ${s?.key}`;
    if (!/^[a-z0-9-]+$/.test(s?.key ?? '') || keys.has(s.key)) err(w, 'key missing, badly formed or used twice');
    keys.add(s?.key);
    const at = STAGES.indexOf(s?.stage);
    if (at < 0) err(w, `unknown stage "${s?.stage}"`); else if (at < last) err(w, 'comes after a later stage'); else last = at;
    if (s?.recipe !== undefined && !(s.recipe === 'whole' && s.stage === 'know')) err(w, 'the only recipe is "whole", on the one know step of a short section');
    if (s?.stage !== 'know' && steps.filter((x) => x?.stage === s?.stage).length > 1) err(w, `a second ${s?.stage} step`);
    if (s?.was !== undefined && !(Array.isArray(s.was) && s.was.length && s.was.every((k) => /^[a-z0-9-]+$/.test(k)))) err(w, '"was" must list step keys');
    if (s?.stage === 'know') {
      text(s.title, MAX.title, w, 'title');
      if (!Array.isArray(s.range)) err(w, 'range must be a list of ranges');
      else for (const r of s.range) if (range(r, w) && !inside(r, pass)) err(w, 'range lies outside the passage');
    }
  }
  if (steps.at(-1)?.stage !== 'check' || steps.filter((s) => s?.stage === 'check').length !== 1) err('steps', 'exactly one check step, the last one');
  for (const s of steps) for (const k of Array.isArray(s?.was) ? s.was : []) if (keys.has(k) && k !== s.key) err(`step ${s.key}`, `"was" names ${k}, a step of today`);
  const whole = know.some((s) => s.recipe === 'whole');
  if (whole && know.length > 1) err('steps', 'recipe "whole" is for a section with one know step');
  if (whole === steps.some((s) => s?.stage === 'outline')) err('steps', 'the order is learned in an outline step, or in the one know step with recipe "whole"');
  if (meta && steps.length !== meta.steps) warn('steps', `${steps.length} steps; badges.json says ${meta.steps}`);
  if (new Set(know.map((s) => words(s.title ?? '').join(' '))).size !== know.length) err('steps', 'two know steps have the same title');
  if (hasText) {
    const all = pass.flatMap(([a, z]) => kjv(a, z).map((v) => v.id));
    const cover = new Map();
    for (const s of know) for (const [a, z] of Array.isArray(s.range) ? s.range : []) for (const id of all) if (id >= a && id <= z) cover.set(id, (cover.get(id) ?? 0) + 1);
    const gaps = all.filter((id) => !cover.has(id)), twice = all.filter((id) => cover.get(id) > 1);
    if (gaps.length) (meta?.required ? warn : err)('steps', `no know step covers ${gaps.length} verses, from ${ref(gaps[0])}`);
    if (twice.length) err('steps', `two know steps cover ${ref(twice[0])}`);
    stats.verseCount = all.length;
  }

  // ---- list ----
  /** What a line says apart from who is in it: the stems of its words that are no names (names stand in many lines) and no plain "says". */
  const telling = (t) => {
    const names = new Set((t.match(/\p{Lu}[\p{L}’']*/gu) ?? []).slice(/^(The|A|An|One|Two|No|Who|Do|In|At|It)\b/.test(t) ? 1 : 0).flatMap((w) => [...stems(w.replace(/[’']s$/, ''))]));
    return new Set([...stems(t)].filter((w) => !names.has(w) && !/^(tell|ask|call|speak|god|lord)$/.test(w)));
  };
  const items = Array.isArray(d.list?.items) ? d.list.items : [], seen = new Set();
  if (!['events', 'thoughts'].includes(d.list?.type)) err('list', 'type must be events or thoughts');
  if (items.length < L.LIST_MIN) err('list', `${items.length} items; six or more are needed`);
  items.forEach((e, i) => {
    const w = `item ${e?.key}`;
    if (!e?.key || seen.has(e.key)) err(w, 'key missing or used twice');
    seen.add(e?.key);
    text(e?.text, MAX.item, w, 'text');
    if (!range(e?.verses, w)) return;
    if (!inside(e.verses, pass)) err(w, 'lies outside the passage');
    const p = items[i - 1];
    if (p?.verses && !e.unordered && !p.unordered && e.verses[0] < p.verses[0]) err(w, `comes before ${p.key} in the text; reorder, or mark it "unordered"`);
    for (const x of items.slice(0, i)) {
      if (!x?.verses || !e.verses) continue;
      if (!e.unordered && !x.unordered && e.verses[0] <= x.verses[1] && x.verses[0] <= e.verses[1]) err(w, `shares verses with ${x.key}: lines of the list must not overlap`);
      const a = new Set(content(x.text ?? '')), b = new Set(content(e.text ?? ''));
      if (a.size && b.size && ([...a].every((t) => b.has(t)) || [...b].every((t) => a.has(t)))) err(w, `its words are all in ${x.key} ("${x.text}" / "${e.text}"): the lines overlap`);
      else if (jaccard(a, b) > 0.7) warn(w, `reads much like ${x.key}`);
      // Someone who knows the passage must be able to tell which of the two came first.
      else if (!e.unordered && !x.unordered) {
        const p = telling(x.text ?? ''), q = telling(e.text ?? ''), both = [...p].filter((t) => q.has(t) && items.filter((i) => telling(i?.text ?? '').has(t)).length < 4);
        if (both.length / Math.max(1, Math.min(p.size, q.size)) > 0.5 && (Math.min(p.size, q.size) > 1 || Math.max(p.size, q.size) < 3)) warn(w, `is near ${x.key} ("${x.text}" / "${e.text}"): does each line name its own occasion?`);
      }
    }
  });

  // ---- the parts of the list ----
  const groups = d.list?.groups;
  if (groups === undefined) { if (items.length >= GROUPS_FROM) err('list', `${items.length} lines need "groups": the parts of the outline`); }
  else if (!Array.isArray(groups) || groups.length < 3 || groups.length > 8) err('groups', 'needs 3 to 8 parts');
  else {
    const gk = new Set(), order = groups.flatMap((g) => g?.items ?? []);
    for (const g of groups) {
      const w = `part ${g?.key}`;
      if (!/^g\d{1,2}$/.test(g?.key ?? '') || gk.has(g.key)) err(w, 'key must look like g1 and be used once');
      gk.add(g?.key);
      text(g?.title, MAX.title, w, 'title');
      if (!Array.isArray(g?.items) || !g.items.length) err(w, 'has no lines');
      else if (g.items.length > 7) warn(w, `${g.items.length} lines; 2 to 5 are wanted`);
    }
    if (order.join() !== items.map((e) => e?.key).join()) err('groups', 'must hold every line of the list once, in the order of the list');
    const titles = groups.map((g) => new Set(content(g?.title ?? '')));
    titles.forEach((a, i) => titles.slice(0, i).forEach((b, j) => { if (a.size && b.size && ([...a].every((t) => b.has(t)) || [...b].every((t) => a.has(t)))) err(`part ${groups[i].key}`, `its words are all in ${groups[j].key}: the parts overlap`); }));
  }

  // ---- written questions ----
  const ids = new Set(), questions = Array.isArray(d.questions) ? d.questions : [];
  const limit = (meta?.minutes ?? 0) >= 65 ? 25 : 12;
  let longest = 0, choices = 0;
  for (const q of questions) {
    const w = `question ${q?.id}`;
    const isMatch = q?.kind === 'match';
    if (!(isMatch ? /^m\d\d$/ : /^q\d{3}$/).test(q?.id ?? '') || ids.has(q.id)) err(w, `id must look like ${isMatch ? 'm01' : 'q001'} and be used once`);
    ids.add(q?.id);
    if (!keys.has(q?.step)) err(w, `step "${q?.step}" does not exist`);
    if (q?.kind !== 'choice' && !isMatch) err(w, 'only choice and match questions are written');
    if (![1, 2, 3].includes(q?.tier)) err(w, 'tier must be 1, 2 or 3');
    if (q?.explain !== undefined && typeof q.explain !== 'boolean') err(w, '"explain" must be true or false');
    for (const r of q?.verses ?? []) if (range(r, w) && !inside(r, pass) && !inside(r, conn)) err(w, `${ref(r[0])} is neither in the passage nor connected`);
    if (!q?.verses?.length) err(w, 'no supporting verses');
    if ((q?.verses ?? []).some((r) => !inside(r, pass)) && !q.show) err(w, 'a question on a connected passage must show it');
    if (q?.show && range(q.show, w) && hasText) {
      const n = kjv(q.show[0], q.show[1]).length;
      if (n > MAX.showVerses) err(w, `shows ${n} verses`); else if (n > 3) warn(w, `shows ${n} verses; three or fewer read better`);
    }
    // The verse is printed above the question: an answer that only says it again asks nothing.
    if (q?.show && hasText && typeof q.right === 'string') {
      const shown = stems(kjv(q.show[0], q.show[1]).map((v) => v.text).join(' ')), right = [...stems(q.right)];
      if (right.length && right.filter((t) => shown.has(t)).length / right.length > 0.5) warn(w, 'the answer stands in the verse shown');
    }
    if (isMatch) {
      if (q.ask !== undefined) text(q.ask, MAX.ask, w, 'ask');
      if (q.why !== undefined) text(q.why, MAX.why, w, 'why');
      const pairs = Array.isArray(q.pairs) ? q.pairs : [];
      if (pairs.length < 3 || pairs.length > 5 || !pairs.every((x) => Array.isArray(x) && x.length === 2)) { err(w, 'needs 3 to 5 pairs of [left, right]'); continue; }
      pairs.forEach(([l, r]) => { text(l, 999, w, 'left side'); text(r, 999, w, 'right side'); });
      if (pairs.some(([l, r]) => typeof l !== 'string' || typeof r !== 'string')) continue;
      if (new Set(pairs.map(([l]) => words(l).join(' '))).size !== pairs.length) err(w, 'two left sides are the same');
      if (new Set(pairs.map(([, r]) => words(r).join(' '))).size !== pairs.length) err(w, 'two right sides are the same');
      pairs.forEach(([, r], i) => pairs.slice(0, i).forEach(([, o]) => { if (jaccard(content(o), content(r)) > 0.7) err(w, `right sides "${o}" and "${r}" are alike`); }));
      for (const [l, r] of pairs) {
        if (r.length > L.MATCH_RIGHT) err(w, `right side "${r}" is over ${L.MATCH_RIGHT} characters`);
        if (l.length > L.MATCH_LEFT) err(w, `left side "${l}" is over ${L.MATCH_LEFT} characters`);
      }
      continue;
    }
    choices++;
    text(q?.ask, MAX.ask, w, 'ask'); text(q?.right, MAX.right, w, 'right'); text(q?.why, MAX.why, w, 'why');
    if (!Array.isArray(q?.wrong) || q.wrong.length !== 3) { err(w, 'needs exactly three wrong choices'); continue; }
    q.wrong.forEach((x) => text(x, MAX.wrong, w, 'wrong choice'));
    if (new Set([q.right, ...q.wrong].map((x) => words(x).join(' '))).size !== 4) err(w, 'two choices are the same');
    const lens = q.wrong.map((x) => String(x).length);
    if (String(q.right).length > Math.max(...lens)) longest++;
    if (String(q.right).length > 14 && String(q.right).length > (lens.reduce((a, b) => a + b) / 3) * 1.6) warn(w, 'right answer is much longer than the others');
    const leak = content(q.right).filter((x) => content(q.ask ?? '').includes(x) && !q.wrong.some((y) => content(y).includes(x)));
    if (leak.length) warn(w, `the question holds a word of the answer: ${leak.join(', ')}`);
    for (const o of questions) if (o !== q && o.kind === 'choice' && ids.has(o.id) && jaccard(content(`${o.ask} ${o.right}`), content(`${q.ask} ${q.right}`)) > 0.75) err(w, `repeats ${o.id}`);
  }
  if (questions.length > limit) warn('questions', `${questions.length} written; ${limit} at most are wanted`);
  if (choices > 5 && longest / choices > L.LONGEST_SHARE) warn('questions', `the right choice is the longest in ${longest} of ${choices}`);

  // ---- classifications (cards under parts) ----
  const sorts = Array.isArray(d.sorts) ? d.sorts : [];
  if (d.sorts !== undefined && !Array.isArray(d.sorts)) err('sorts', 'must be a list');
  const sortKeys = new Set();
  for (const c of sorts) {
    const w = `classification ${c?.key}`;
    if (!/^c\d\d$/.test(c?.key ?? '') || sortKeys.has(c.key)) err(w, 'key must look like c01 and be used once');
    sortKeys.add(c?.key);
    if (!keys.has(c?.step)) err(w, `step "${c?.step}" does not exist`);
    else if ((d.steps ?? []).find((s) => s.key === c.step)?.stage === 'verses') err(w, 'the key verses step asks no classification');
    text(c?.ask, MAX.ask, w, 'ask');
    const bins = Array.isArray(c?.bins) ? c.bins : [], cards = [], binKeys = new Set(), cardKeys = new Set();
    if (bins.length < 2 || bins.length > 8) err(w, 'needs 2 to 8 parts');
    for (const b of bins) {
      if (!b?.key || binKeys.has(b.key)) err(w, `part "${b?.key}" has no key or one used twice`);
      binKeys.add(b?.key);
      text(b?.title, MAX.title, w, `title of part ${b?.key}`);
      if (!Array.isArray(b?.items) || !b.items.length) { err(w, `part ${b?.key} has no cards`); continue; }
      for (const x of b.items) {
        const cw = `${w} card ${x?.key}`;
        if (!/^[a-z]?\d{1,3}$/.test(x?.key ?? '') || cardKeys.has(x.key)) err(cw, 'key must look like 1 or a1 and be used once');
        cardKeys.add(x?.key);
        for (const r of x?.verses ?? []) if (range(r, cw) && !inside(r, pass) && !inside(r, conn)) err(cw, `${ref(r[0])} is neither in the passage nor connected`);
        if (!x?.verses?.length) err(cw, 'no supporting verses');
        if (x?.text === undefined) { if (x?.verses?.length !== 1 || x.verses[0][0] !== x.verses[0][1]) err(cw, 'a card without text needs one verse'); continue; }
        text(x.text, MAX.item, cw, 'text');
        for (const o of cards) if (words(o.text).join(' ') === words(x.text).join(' ')) err(cw, `reads like card ${o.key}`); else if (o.bin !== b.key && jaccard(stems(o.text), stems(x.text)) > 0.6) warn(cw, `is much like card ${o.key} of another part`);
        cards.push({ key: x.key, bin: b.key, text: x.text });
        const own = [...stems(b.title ?? '')].filter((s) => stems(x.text).has(s));
        if (own.length && !bins.some((o) => o !== b && own.every((s) => stems(o?.title ?? '').has(s)))) warn(cw, `shares "${own.join(', ')}" with its own title: it gives itself away`);
      }
    }
    if (cardKeys.size < 5) err(w, `${cardKeys.size} cards; 5 or more are needed, 8 to 16 give several questions`);
    else if (cardKeys.size < 8) warn(w, `${cardKeys.size} cards; 8 or more give several questions`);
  }

  // ---- quotes ----
  for (const q of d.quotes ?? []) {
    const w = `quote ${q?.key}`;
    if (!d.people?.[q?.speaker]) err(w, `speaker "${q?.speaker}" has no name in people`);
    if (!inside([q?.verse, q?.verse], pass)) err(w, 'lies outside the passage');
    if (!hasText) continue;
    for (const v of have) {
      const t = versesOf(v, q.verse, q.verse)[0]?.text ?? '';
      if (/\b(said|saith|answered|spake)\b/i.test(t.split(/[,:]/)[0])) err(w, `${v} verse is not spoken words alone`);
      if (d.people?.[q.speaker] && find(t, d.people[q.speaker], true).length) warn(w, `${v} verse names the speaker`);
    }
  }

  // ---- blanks (the official version's blankable words) ----
  const official = String(opts.blankBible ?? 'KJV').toUpperCase();
  const officialText = have.includes(official);
  const officialVerses = (a, z) => (officialText ? versesOf(official, a, z) : []);
  const noBlank = (d.noBlank ?? []).filter((r) => Array.isArray(r) && r.length === 2);
  const marked = { verses: {}, slips: {} };
  const verseTexts = new Map(); // id -> official text, for the verses of the passage and the connected ranges
  const textOfVerse = (id) => { if (!verseTexts.has(id)) verseTexts.set(id, officialVerses(id, id)[0]?.text); return verseTexts.get(id); };
  const passageVerses = hasText || officialText ? pass.flatMap(([a, z]) => officialVerses(a, z)) : [];
  if (opts.blanks === null) warn('blanks', 'has no blanks file: words to hide are picked from the open version, not from the official one');
  if (typeof opts.blanks === 'string') {
    const parsed = parseBlanks(opts.blanks);
    for (const e of parsed.errors) err(`blanks line ${e.line}${e.id ? ` (${ref(e.id)})` : ''}`, e.message);
    const markedVerses = [];
    for (const l of parsed.lines) {
      const w = `blanks ${ref(l.id)}`;
      if (!inside([l.id, l.id], pass) && !inside([l.id, l.id], conn)) { err(w, 'is neither in the passage nor connected'); continue; }
      if (inside([l.id, l.id], noBlank)) { if (l.marks.length) err(w, 'has marks in a noBlank verse'); continue; }
      if (officialText) {
        const want = textOfVerse(l.id);
        const got = l.tokens.join(' ');
        if (want === undefined) { err(w, `does not exist in the ${official}`); continue; }
        if (flat(want) !== got) {
          const a = tokensOf(want), b = l.tokens;
          const at = a.findIndex((t, i) => t !== b[i]);
          err(w, `text is not the ${official} word for word${at >= 0 ? ` (at word ${at + 1}: "${b[at] ?? ''}" for "${a[at]}")` : ' (it is longer)'}`);
          continue;
        }
      }
      if (l.marks.length) { marked.verses[l.id] = markRows(l, have.filter((v) => v !== official).map((v) => versesOf(v, l.id, l.id)[0]?.text ?? '')); markedVerses.push(l); }
    }
    stats.blankLines = markedVerses.length;
    if (officialText) {
      const required = meta?.required === true, big = passageVerses.length > 150;
      const keyIds = new Set(key.map((v) => v.id));
      for (const v of passageVerses) {
        const n = words(v.text).length, got = marked.verses[v.id]?.length ?? 0;
        if (keyIds.has(v.id)) { if (n >= 12 && got < 5) warn(`blanks ${ref(v.id)}`, `key verse of ${n} words has ${got} marks; 5 or more are wanted`); continue; }
        if (!required && !big && n >= 8 && got < 3 && !inside([v.id, v.id], noBlank)) warn(`blanks ${ref(v.id)}`, `verse of ${n} words has ${got} marks; 3 or more are wanted`);
      }
      if (big && markedVerses.length < 60) warn('blanks', `${markedVerses.length} verses are marked; 60 or more are wanted in a section of ${passageVerses.length} verses`);
    }
  }

  // ---- slips (hand-made cuts of long verses) ----
  if (d.slips !== undefined && (!d.slips || typeof d.slips !== 'object' || Array.isArray(d.slips))) err('slips', 'must be an object of verse id to text');
  for (const [vid, str] of Object.entries(d.slips && typeof d.slips === 'object' && !Array.isArray(d.slips) ? d.slips : {})) {
    const id = Number(vid), w = `slips ${Number.isInteger(id) ? ref(id) : vid}`;
    if (!Number.isInteger(id) || typeof str !== 'string') { err(w, 'needs a verse id and a text with bars'); continue; }
    if (!inside([id, id], pass) && !inside([id, id], conn)) { err(w, 'is neither in the passage nor connected'); continue; }
    const sl = parseSlips(str);
    // An empty text: this verse is never cut into slips.
    if (str.trim() === '') { marked.slips[id] = []; continue; }
    if (sl.pieces.some((p) => p.length === 0)) { err(w, 'has an empty slip'); continue; }
    const n = sl.pieces.length;
    if (n < 4 || n > 12) err(w, `${n} slips; 6 to 12 are wanted`); else if (n < 5 && sl.tokens.length > 18) warn(w, `${n} slips; 6 or more are wanted`);
    for (const p of sl.pieces) {
      if (p.length > 9) err(w, `a slip of ${p.length} words ("${p.join(' ')}"); 1 to 9 are allowed`);
      else if (p.length < 2 || p.length > 7) warn(w, `a slip of ${p.length} word${p.length === 1 ? '' : 's'} ("${p.join(' ')}"); 2 to 5 read best`);
      // A small word that ends a clause ("which are before,") is a natural end.
      if (p !== sl.pieces.at(-1) && !/[,;:.?!)]$/.test(p.at(-1)) && SLIP_NO_END.has(slipEnd(p))) err(w, `slip "${p.join(' ')}" ends in "${slipEnd(p)}"`);
    }
    if (officialText) {
      const want = textOfVerse(id);
      if (want === undefined) { err(w, `does not exist in the ${official}`); continue; }
      const a = tokensOf(want), b = sl.tokens;
      if (a.join(' ') !== b.join(' ')) { const at = a.findIndex((t, i) => t !== b[i]); err(w, `is not the ${official} word for word${at >= 0 ? ` (at word ${at + 1}: "${b[at] ?? ''}" for "${a[at]}")` : ' (it is longer)'}`); continue; }
    }
    marked.slips[id] = sl.cuts;
  }
  if (officialText) {
    for (const v of key) {
      const n = words(v.text).length;
      if (n >= 13 && n <= 45 && d.slips?.[v.id] === undefined) warn(`slips ${ref(v.id)}`, `key verse of ${n} words has no hand-made slips`);
    }
  }

  // ---- topics ----
  const topics = Array.isArray(d.topics) ? d.topics : [];
  if (d.topics !== undefined && !Array.isArray(d.topics)) err('topics', 'must be a list');
  const topicKeys = new Set(), topicTexts = [];
  const passIds = officialText || hasText ? new Set(pass.flatMap(([a, z]) => (officialText ? officialVerses(a, z) : kjv(a, z)).map((v) => v.id))) : null;
  for (const t of topics) {
    const w = `topic ${t?.key}`;
    if (!/^t\d\d$/.test(t?.key ?? '') || topicKeys.has(t.key)) err(w, 'key must look like t01 and be used once');
    topicKeys.add(t?.key);
    if (typeof t?.text !== 'string' || !t.text.trim()) err(w, 'text is empty');
    else {
      text(t.text, 999, w, 'text');
      if (t.text.length > L.TOPIC_TEXT) err(w, `text is ${t.text.length} characters; the limit is ${L.TOPIC_TEXT}`);
      for (const o of topicTexts) if (words(o.text).join(' ') === words(t.text).join(' ') || jaccard(content(o.text), content(t.text)) > 0.7) err(w, `reads like ${o.key}: "${o.text}"`);
      topicTexts.push({ key: t.key, text: t.text });
    }
    const idList = (name, min) => {
      const v = t?.[name];
      if (!Array.isArray(v) || !v.every(Number.isInteger)) { err(w, `"${name}" must be a list of verse ids`); return []; }
      if (v.length < min) err(w, `"${name}" needs ${min} or more verses`);
      if (new Set(v).size !== v.length) err(w, `"${name}" names a verse twice`);
      for (const id of v) {
        if (!inside([id, id], pass)) err(w, `${ref(id)} in "${name}" lies outside the passage`);
        else if (passIds && !passIds.has(id)) err(w, `${ref(id)} in "${name}" does not exist`);
      }
      return v;
    };
    const eligible = idList('verses', 1), also = t?.also === undefined ? [] : idList('also', 0), wrong = idList('wrong', L.TOPIC_WRONG);
    for (const id of eligible) {
      if (inside([id, id], noBlank)) err(w, `${ref(id)} is a noBlank verse: it cannot be the answer`);
      if (also.includes(id)) err(w, `${ref(id)} is in both "verses" and "also"`);
      // The author justifies each pair; a reader sees the reason after answering.
      if (typeof t?.why?.[id] !== 'string') err(w, `${ref(id)} has no reason in "why"`);
      else { text(t.why[id], MAX.why, w, `why ${ref(id)}`, true); badRefs(t.why[id]).forEach((r) => err(w, `why ${ref(id)} names ${r}, which does not exist`)); }
    }
    for (const id of Object.keys(t?.why ?? {})) if (!eligible.includes(+id)) err(w, `"why" has a reason for ${ref(+id)}, which is not in "verses"`);
    for (const id of wrong) {
      if (eligible.includes(id) || also.includes(id)) err(w, `${ref(id)} is a wrong choice and also in "verses" or "also"`);
      if (inside([id, id], noBlank)) err(w, `${ref(id)} is a noBlank verse: it cannot be a wrong choice`);
    }
    if (!officialText && !hasText) continue;
    const textOf = (id) => (officialText ? textOfVerse(id) : kjv(id, id)[0]?.text);
    const mine = stems(t.text ?? '');
    const shares = (id) => { const vs = stems(textOf(id) ?? ''); return [...mine].filter((x) => vs.has(x)).length >= 2; };
    const usable = eligible.filter((id) => textOf(id) !== undefined);
    if (usable.length && usable.every(shares)) err(w, `every verse that may be the answer shares two or more words with the topic ("${t.text}"): the answer is given away; put the obvious verses in "also"`);
    else for (const id of usable) if (shares(id)) warn(w, `${ref(id)} shares two or more words with the topic: it gives the answer away`);
    for (const id of usable) { const n = words(textOf(id)).length; if (n > 45) warn(w, `${ref(id)} has ${n} words; a verse of 45 or fewer reads better as a choice`); }
    const usableWrong = wrong.filter((id) => { const n = words(textOf(id) ?? '').length; return n >= 4 && n <= 45; });
    if (usableWrong.length < L.TOPIC_WRONG) err(w, `only ${usableWrong.length} wrong choices have 4 to 45 words; ${L.TOPIC_WRONG} are needed`);
  }

  const lines = [`${d.badge}/${d.section}: ${stats.verseCount ?? '?'} verses, ${steps.length} steps, ${items.length} ${d.list?.type ?? 'list items'}, ${questions.length} written`];
  if (!hasText) lines.push('  note: no Bible text was given, so these were not checked: that verses exist, key verses, step coverage, shown verses, quote wording');
  Object.assign(stats, { steps: steps.length, written: questions.length, listItems: items.length, minutes: meta?.minutes, topics: topics.length });
  return { errors, warnings: [...new Set(warnings)], lines, stats, blanks: marked };
}

export function checkCatalog(d, opts = {}) {
  const { fileName, versesOf: provider } = opts;
  const L = mergeLimits(opts.limits);
  const have = provider ? (opts.bibles ?? ['KJV']).map((a) => String(a).toUpperCase()) : [];
  const versesOf = (abbr, a, z) => provider(abbr, a, z) ?? [];
  const { errors, warnings, err, warn, hasText } = toolkit(versesOf, have);
  const stats = { textChecked: hasText };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { errors: ['file: not a JSON object'], warnings, lines: [], stats };
  if (d.format !== 'explore-catalog/1') err('file', `format is ${JSON.stringify(d.format)}, not "explore-catalog/1"`);
  for (const k of ['badge', 'lang']) if (typeof d[k] !== 'string' || !d[k].trim()) err('file', `"${k}" is missing`);
  if (fileName !== undefined && typeof d.badge === 'string') {
    const wantName = `${d.badge.replace(/^kth\./, '')}.json`;
    if (fileName !== wantName) err('file', `name should be ${wantName}`);
  }
  const entries = Array.isArray(d.entries) ? d.entries : [], numbers = Array.isArray(d.numbers) ? d.numbers : [], quotes = Array.isArray(d.quotes) ? d.quotes : [];
  const keys = new Map();
  for (const e of [...entries, ...numbers]) { if (keys.has(e.key)) err(e.key, 'key used twice'); keys.set(e.key, e);
    // A number that is asked nowhere is kept as a wrong choice.
    if (!e.verses?.length && e.type !== 'number') err(e.key, 'no verses'); }
  const groups = {};
  const textOf = (v, id) => versesOf(v, id, id)[0]?.text;
  for (const e of entries) {
    if (!ENTRY_TYPES.includes(e.type)) err(e.key, `unknown type ${e.type}`);
    if (!e.group) err(e.key, 'no group');
    if (e.same && !keys.has(e.same)) err(e.key, `same: "${e.same}" does not exist`);
    if (e.same && keys.get(e.same)?.same) err(e.key, `same must name the main entry, not "${e.same}"`);
    for (const k of e.kin ?? []) if (!keys.has(k)) err(e.key, `kin: "${k}" does not exist`);
    if (hasText) {
      const none = (e.verses ?? []).filter((id) => !have.some((v) => hits(e, textOf(v, id) ?? '', v).length));
      if (none.length) err(e.key, `no form of it stands in ${none.slice(0, 5).map(ref).join(', ')}`);
    }
    for (const v of have) if (!e.forms?.[v]?.length) warn(e.key, `no form in ${v}: not asked there`);
    if (!e.quiet) for (const g of [e.group, e.also].filter(Boolean)) (groups[`${e.type}/${g}`] ??= new Set()).add(e.same ?? e.key);
  }
  for (const [g, s] of Object.entries(groups)) if (s.size < L.GROUP_MIN) warn(g, `only ${s.size} different entries; four are needed${/^thing/.test(g) ? ', so none of them is asked' : ''}`);
  for (const q of quotes) {
    if (!keys.has(q.speaker)) err(q.key, `speaker "${q.speaker}" is not an entry`);
    if (!hasText) continue;
    for (const [v, t] of Object.entries(q.text ?? {})) {
      if (!have.includes(v.toUpperCase())) continue;
      if (!words(textOf(v.toUpperCase(), q.verse) ?? '').join(' ').includes(words(t).join(' '))) err(q.key, `${v} text is not word for word in the verse`);
    }
  }
  const lines = [`${d.badge}: ${entries.length} entries, ${numbers.length} numbers, ${quotes.length} quotes`];
  if (!hasText) lines.push('  note: no Bible text was given, so these were not checked: forms standing in their verses, quote wording');
  Object.assign(stats, { entries: entries.length, numbers: numbers.length, quotes: quotes.length });
  return { errors, warnings: [...new Set(warnings)], lines, stats };
}
