// The content rules for Explore section files (format "explore-section/3") and catalogs ("explore-catalog/1"),
// see content-format.md and design-content.md section 6.
//
// One module, used by the module builder (build-explore.mjs), the standalone checker (validate-section.mjs) and
// the tests. It reads no files and opens no databases: Bible text comes from a provider the caller passes in, so it
// works with any SQLite binding. Its rules are those of round2/validate-content.mjs, which stays a standalone
// copy; scripts/explore/make-check.mjs adds the rules that need the question makers.
//
//   checkSection(data, { fileName?, versesOf?, bibles?, meta?, limits? }) -> { errors, warnings, lines, stats }
//   checkCatalog(data, { fileName?, versesOf?, bibles?, limits? })        -> { errors, warnings, lines, stats }
//
//   versesOf  (abbr, start, end) -> [{ id, text }] in verse order, for the Bible versions in `bibles`.
//             Without it the rules that need verse text are skipped (see the note in `lines`).
//   bibles    abbreviations the provider can answer, e.g. ['KJV', 'BSB', 'ASV']. Default ['KJV']. KJV is needed.
//   meta      the section's entry in badges.json: `passages` must equal it; `steps` is the planned step count;
//             `minutes` (65 or more = a long section) and `required` set limits.
//   limits    overrides of DEFAULT_LIMITS (shallow; `MAX` merges key by key).
//
// Every message is `<where>: <what>`.

export const STAGES = ['know', 'understand', 'connect', 'verses', 'check'];
export const RECIPES = ['order', 'names', 'closer'];
export const VERSE_RECIPES = ['help', 'memory'];
export const ENTRY_TYPES = ['person', 'place', 'people', 'thing'];

export const DEFAULT_LIMITS = {
  MAX: { ask: 120, right: 40, wrong: 40, why: 120, item: 60, title: 40, summary: 140, showVerses: 6 },
  LIST_MIN: 6,
  GROUP_MIN: 4,
  LONGEST_SHARE: 0.45,
};

// ---------------------------------------------------------------------------------------------------------------
// Words, as in round2/lib/common.mjs
// ---------------------------------------------------------------------------------------------------------------

export const fold = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, "'");
export const words = (s) => fold(s).replace(/'/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const STOP = new Set(`between thus whatsoever whosoever upward also all after again among any because been behold being cannot every furthermore however indeed many much neither now thereby therefore thereof therein though until while wherefore wherein whereof whether within without yes a an and are art as at be been before but by did do does doth even every for forth from go had has hast hath have he her here him himself his how i in into is it its let like may me mine more my neither no nor not now o of off on one only or our out over own saith saying said say shall shalt she so spake spoke such than that the thee their them then there thereof these they thine thing things this those thou through thy to unto up upon us very was we were what when where which who whom whose whoso why will with ye yea yet you your`.split(' '));
export const content = (s) => words(s).filter((w) => !STOP.has(w));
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
  const text = (v, max, w, what) => {
    if (typeof v !== 'string' || !v.trim()) { err(w, `${what} is empty`); return; }
    if (v !== v.trim() || /\s\s/.test(v)) err(w, `${what} has stray spaces`);
    if (v.length > max) (v.length > (max === 40 ? 64 : max * 1.25) ? err : warn)(w, `${what} is ${v.length} characters; the limit is ${max}`);
    if (/\b\d{1,3}\s?:\s?\d{1,3}\b/.test(v)) err(w, `${what} gives a chapter and verse`);
    if (/\b(KJV|BSB|ASV|NIV|ESV|King James)\b/.test(v)) err(w, `${what} names a Bible version`);
    if (/['"]/.test(v)) warn(w, `${what} uses a straight quote`);
    if (/\b(favour|honour|labour|neighbour|saviour|colour|centre|judgement|travell)/i.test(v)) warn(w, `${what} is not in American spelling`);
  };
  return { errors, warnings, err, warn, hasText, kjv, inside, range, text };
}

const mergeLimits = (o = {}) => ({ ...DEFAULT_LIMITS, ...o, MAX: { ...DEFAULT_LIMITS.MAX, ...(o.MAX ?? {}) } });

export function checkSection(d, opts = {}) {
  const { fileName, versesOf: provider, meta } = opts;
  const L = mergeLimits(opts.limits);
  const have = provider ? (opts.bibles ?? ['KJV']).map((a) => String(a).toUpperCase()) : [];
  const versesOf = (abbr, a, z) => provider(abbr, a, z) ?? [];
  const { errors, warnings, err, warn, hasText, kjv, inside, range, text } = toolkit(versesOf, have);
  const { MAX } = L;
  const stats = { textChecked: hasText };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { errors: ['file: not a JSON object'], warnings, lines: [], stats };

  // ---- head ----
  if (d.format !== 'explore-section/3') err('file', `format is ${JSON.stringify(d.format)}, not "explore-section/3"`);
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
  for (const role of ['keyVerses', 'noBlank', 'noPlace', 'reading']) for (const r of d[role] ?? []) if (range(r, role) && !inside(r, pass)) err(role, `${ref(r[0])} lies outside the passage`);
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
    if (s?.stage === 'understand' && !RECIPES.includes(s.recipe)) err(w, `recipe must be ${RECIPES.join(', ')}`);
    if (s?.stage === 'verses' && !VERSE_RECIPES.includes(s.recipe)) err(w, 'recipe must be help or memory');
    if (s?.stage === 'know') {
      text(s.title, MAX.title, w, 'title');
      if (!Array.isArray(s.range)) err(w, 'range must be a list of ranges');
      else for (const r of s.range) if (range(r, w) && !inside(r, pass)) err(w, 'range lies outside the passage');
    }
  }
  if (steps.at(-1)?.stage !== 'check' || steps.filter((s) => s?.stage === 'check').length !== 1) err('steps', 'exactly one check step, the last one');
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
    if (p?.verses && !e.unordered && !p.unordered) {
      if (e.verses[0] < p.verses[0]) err(w, `comes before ${p.key} in the text; reorder, or mark it "unordered"`);
      else if (e.verses[0] <= p.verses[1]) warn(w, `shares verses with ${p.key}: neither is asked by verse, and they are never compared`);
    }
    for (const x of items.slice(0, i)) if (jaccard(content(x.text ?? ''), content(e.text ?? '')) > 0.7) warn(w, `reads much like ${x.key}`);
  });

  // ---- written questions ----
  const ids = new Set(), questions = Array.isArray(d.questions) ? d.questions : [];
  const limit = (meta?.minutes ?? 0) >= 65 ? 25 : 12;
  let longest = 0;
  for (const q of questions) {
    const w = `question ${q?.id}`;
    if (!/^q\d{3}$/.test(q?.id ?? '') || ids.has(q.id)) err(w, 'id must look like q001 and be used once');
    ids.add(q?.id);
    if (!keys.has(q?.step)) err(w, `step "${q?.step}" does not exist`);
    if (q?.kind !== 'choice') err(w, 'only choice questions are written now');
    if (![1, 2, 3].includes(q?.tier)) err(w, 'tier must be 1, 2 or 3');
    for (const r of q?.verses ?? []) if (range(r, w) && !inside(r, pass) && !inside(r, conn)) err(w, `${ref(r[0])} is neither in the passage nor connected`);
    if (!q?.verses?.length) err(w, 'no supporting verses');
    if ((q?.verses ?? []).some((r) => !inside(r, pass)) && !q.show) err(w, 'a question on a connected passage must show it');
    if (q?.show && range(q.show, w) && hasText) {
      const n = kjv(q.show[0], q.show[1]).length;
      if (n > MAX.showVerses) err(w, `shows ${n} verses`); else if (n > 3) warn(w, `shows ${n} verses; three or fewer read better`);
    }
    text(q?.ask, MAX.ask, w, 'ask'); text(q?.right, MAX.right, w, 'right'); text(q?.why, MAX.why, w, 'why');
    if (!Array.isArray(q?.wrong) || q.wrong.length !== 3) { err(w, 'needs exactly three wrong choices'); continue; }
    q.wrong.forEach((x) => text(x, MAX.wrong, w, 'wrong choice'));
    if (new Set([q.right, ...q.wrong].map((x) => words(x).join(' '))).size !== 4) err(w, 'two choices are the same');
    const lens = q.wrong.map((x) => String(x).length);
    if (String(q.right).length > Math.max(...lens)) longest++;
    if (String(q.right).length > 14 && String(q.right).length > (lens.reduce((a, b) => a + b) / 3) * 1.6) warn(w, 'right answer is much longer than the others');
    const leak = content(q.right).filter((x) => content(q.ask ?? '').includes(x) && !q.wrong.some((y) => content(y).includes(x)));
    if (leak.length) warn(w, `the question holds a word of the answer: ${leak.join(', ')}`);
    for (const o of questions) if (o !== q && ids.has(o.id) && jaccard(content(`${o.ask} ${o.right}`), content(`${q.ask} ${q.right}`)) > 0.75) err(w, `repeats ${o.id}`);
  }
  if (questions.length > limit) warn('questions', `${questions.length} written; ${limit} at most are wanted`);
  if (questions.length > 5 && longest / questions.length > L.LONGEST_SHARE) warn('questions', `the right choice is the longest in ${longest} of ${questions.length}`);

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

  const lines = [`${d.badge}/${d.section}: ${stats.verseCount ?? '?'} verses, ${steps.length} steps, ${items.length} ${d.list?.type ?? 'list items'}, ${questions.length} written`];
  if (!hasText) lines.push('  note: no Bible text was given, so these were not checked: that verses exist, key verses, step coverage, shown verses, quote wording');
  Object.assign(stats, { steps: steps.length, written: questions.length, listItems: items.length, minutes: meta?.minutes });
  return { errors, warnings: [...new Set(warnings)], lines, stats };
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
  for (const e of [...entries, ...numbers]) { if (keys.has(e.key)) err(e.key, 'key used twice'); keys.set(e.key, e); if (!e.verses?.length) err(e.key, 'no verses'); }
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
