// The content rules for one Explore section file (format "explore-section/2", see content-format.md).
//
// One module, used by the module builder (build-explore.mjs) and by the standalone section checker
// (validate-section.mjs). It reads no files and opens no databases: the Bible text comes from a provider
// the caller passes in, so it works with any SQLite binding.
//
//   checkSection(data, { fileName?, versesOf?, bibles?, limits? }) -> { errors, warnings, lines, stats }
//
//   data      the parsed section file.
//   fileName  the file's base name; when given it must be `<badge without "kth.">.<section>.json`.
//   versesOf  (abbr, start, end) -> [{ id, text }] in verse order, for the Bible versions in `bibles`.
//             Without it the rules that need verse text are skipped (see the note in `lines`): that verses exist
//             in the KJV, quote wording, wording tied to one version, usable verses for blanks, and coverage.
//   bibles    abbreviations the provider can answer, e.g. ['KJV', 'BSB', 'ASV']. Default ['KJV']. KJV is needed.
//   limits    overrides of DEFAULT_LIMITS (shallow; `MAX` and `SECONDS` merge key by key), so a tiny synthetic
//             fixture can pass with steps of six questions.
//
// Every message is `<where>: <what>`. The limits below stay in step with content-format.md.

export const STAGES = ['know', 'understand', 'connect', 'verses', 'check'];
export const KINDS = ['choice', 'truefalse', 'sequence', 'match'];
export const FILL = ['blanks', 'place', 'odd', 'who_said', 'verse_order', 'review'];
export const HELP = ['bank', 'letters', 'none', 'verse'];

export const DEFAULT_LIMITS = {
  MAX: { ask: 120, say: 120, right: 40, wrong: 40, why: 120, item: 45, left: 32, pair: 36, title: 40, summary: 140 },
  // Seconds a first try takes, by kind: the basis of the step and section minutes.
  SECONDS: { choice: 22, truefalse: 15, sequence: 40, match: 40, place: 22, odd: 40, who_said: 20, verse_order: 45, review: 25, blanks_bank: 30, blanks_letters: 40, blanks_none: 45, blanks_verse: 75 },
  STEP_Q: [10, 15],
  VERSE_STEP_Q: [8, 12],
  STEP_SECONDS: [200, 420],
  LENGTH_EDGE: 1.6,       // the right choice may not be this many times longer (or shorter) than the average wrong one
  LONGEST_SHARE: 0.45,    // share of choice questions whose right answer is strictly the longest
  DUPLICATE: 0.8,         // overlap of content words: a repeat
  NEAR: 0.62,             // overlap of content words: close
};

const words = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f’']/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const STOP = new Set('a an and are as at be been before but by did do does for from god had has have he her him his how in into is it its no not noah of on one or out she so that the their them then these they this to was were what when where which who why will with would put order match each'.split(' '));
const content = (s) => new Set(words(s).filter((w) => !STOP.has(w)));
const overlap = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / (a.size + b.size - n); };
export const ref = (id) => `${Math.floor(id / 1e6)}.${Math.floor(id / 1000) % 1000}:${id % 1000}`;

export function checkSection(d, opts = {}) {
  const { fileName, versesOf: provider } = opts;
  const L = { ...DEFAULT_LIMITS, ...(opts.limits ?? {}), MAX: { ...DEFAULT_LIMITS.MAX, ...(opts.limits?.MAX ?? {}) }, SECONDS: { ...DEFAULT_LIMITS.SECONDS, ...(opts.limits?.SECONDS ?? {}) } };
  const { MAX, SECONDS, STEP_Q, VERSE_STEP_Q, STEP_SECONDS, LENGTH_EDGE, LONGEST_SHARE, DUPLICATE, NEAR } = L;
  const have = provider ? (opts.bibles ?? ['KJV']).map((a) => String(a).toUpperCase()) : [];
  const hasText = have.includes('KJV');
  const versesOf = (abbr, a, z) => (hasText ? provider(abbr, a, z) ?? [] : []);

  const errors = [], warnings = [];
  const err = (where, m) => errors.push(`${where}: ${m}`), warn = (where, m) => warnings.push(`${where}: ${m}`);
  const stats = { textChecked: hasText };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { errors: ['file: not a JSON object'], warnings, lines: [], stats };

  // ---- head ----
  if (d.format !== 'explore-section/2') err('file', `format is ${JSON.stringify(d.format)}, not "explore-section/2"`);
  for (const k of ['badge', 'section', 'title', 'lang']) if (typeof d[k] !== 'string' || !d[k].trim()) err('file', `"${k}" is missing`);
  if (!/^[a-z0-9-]+$/.test(d.section ?? '')) err('file', 'section key may hold only a-z, 0-9 and "-"');
  if (!/^[a-z0-9.-]+$/.test(d.badge ?? '')) err('file', 'badge key may hold only a-z, 0-9, "." and "-"');
  if (fileName !== undefined) {
    const wantName = `${String(d.badge).replace(/^kth\./, '')}.${d.section}.json`;
    if (fileName !== wantName) err('file', `file name should be ${wantName}`);
  }
  if (!Number.isInteger(d.revision) || d.revision < 1) err('file', 'revision must be 1 or more');

  // ---- ranges ----
  const goodRange = (r, where) => {
    if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isInteger)) { err(where, `${JSON.stringify(r)} is not [start, end]`); return false; }
    const [a, z] = r;
    if (z < a) { err(where, `range ${ref(a)} to ${ref(z)} ends before it starts`); return false; }
    if (Math.floor(a / 1e6) !== Math.floor(z / 1e6)) { err(where, 'range crosses into another book'); return false; }
    if (hasText) {
      if (!versesOf('KJV', a, a).length) { err(where, `${ref(a)} does not exist in the KJV`); return false; }
      if (z % 1000 !== 999 && !versesOf('KJV', z, z).length) { err(where, `${ref(z)} does not exist in the KJV`); return false; }
    }
    return true;
  };
  const list = (v, where, need = true) => {
    if (!Array.isArray(v)) { if (need || v !== undefined) err(where, 'must be a list of ranges'); return []; }
    if (need && !v.length) err(where, 'needs at least one range');
    return v.filter((r) => goodRange(r, where));
  };
  const inside = (r, set) => set.some(([a, z]) => r[0] >= a && r[1] <= z);
  const passages = list(d.passages, 'passages');
  const connected = (d.connected ?? []).map((c, i) => (goodRange(c?.range, `connected[${i}]`) ? c.range : null)).filter(Boolean);
  for (const [role, need] of [['reading', false], ['keyVerses', true], ['noBlank', false]]) {
    for (const r of list(d[role], role, need)) if (!inside(r, passages)) err(role, `${ref(r[0])} lies outside the passage`);
  }
  const verseCount = hasText ? new Set(passages.flatMap(([a, z]) => versesOf('KJV', a, z).map((v) => v.id))).size : null;

  // ---- text ----
  const text = (v, max, where, what, min = 1) => {
    if (typeof v !== 'string' || v.trim().length < min) { err(where, `${what} is empty`); return ''; }
    if (v !== v.trim() || /\s\s/.test(v)) err(where, `${what} has stray spaces`);
    if (v.length > max) err(where, `${what} is ${v.length} characters; the limit is ${max}`);
    if (/\b\d{1,3}\s?:\s?\d{1,3}\b/.test(v)) err(where, `${what} gives a chapter and verse`);
    if (/\b(what|which) (chapter|verse) (is|has|was|says|tells)\b/i.test(v)) err(where, `${what} asks for a chapter or verse`);
    if (/\b(KJV|BSB|ASV|NIV|ESV|King James|translation)\b/i.test(v)) err(where, `${what} names a Bible version`);
    if (/['"]/.test(v)) warn(where, `${what} uses a straight quote; use ’ “ ”`);
    if (/<|&[a-z]+;/i.test(v)) err(where, `${what} holds markup`);
    return v;
  };
  text(d.title, MAX.title, 'title', 'title');
  if (d.summary !== undefined) text(d.summary, MAX.summary, 'summary', 'summary');

  // ---- points, people, quotes ----
  const seenPoints = new Set();
  for (const p of d.points ?? []) {
    const w = `point ${p.key}`;
    if (!p.key || seenPoints.has(p.key)) err(w, 'key is missing or used twice');
    seenPoints.add(p.key);
    if (goodRange(p.range, w) && !inside(p.range, passages)) err(w, 'lies outside the passage');
    if (p.title !== undefined) text(p.title, MAX.item, w, 'title');
  }
  if ((d.points ?? []).length < 3) err('points', 'at least three are needed');
  const seenQuotes = new Set();
  for (const q of d.quotes ?? []) {
    const w = `quote ${q.key}`;
    if (!q.key || seenQuotes.has(q.key)) err(w, 'key is missing or used twice');
    seenQuotes.add(q.key);
    const name = d.people?.[q.speaker];
    if (!name) { err(w, `speaker "${q.speaker}" has no name in people`); continue; }
    if (!goodRange([q.verse, q.verse], w)) continue;
    if (!inside([q.verse, q.verse], passages)) err(w, 'lies outside the passage');
    if (!q.whole === !q.text) err(w, 'needs either "whole": true or "text" by version, not both');
    for (const abbr of have) {
      const verse = versesOf(abbr, q.verse, q.verse)[0]?.text;
      if (!verse) { err(w, `${abbr} lacks ${ref(q.verse)}`); continue; }
      const said = q.whole ? verse : q.text?.[abbr];
      if (!said) { warn(w, `no text for ${abbr}: not asked in that version`); continue; }
      if (!q.whole && !words(verse).join(' ').includes(words(said).join(' '))) err(w, `${abbr} text is not word for word in the verse`);
      if (words(said).join(' ').match(new RegExp(`\\b${words(name).join(' ')}\\b`))) err(w, `${abbr} text names the speaker`);
      if (q.whole && /\b(said|saying|spake|spoke|answered)\b/i.test(verse)) err(w, `${abbr} verse is not spoken words alone`);
    }
  }

  // ---- steps ----
  const steps = Array.isArray(d.steps) ? d.steps : [];
  const stepBy = new Map();
  let lastStage = 0;
  for (const s of steps) {
    const w = `step ${s.key}`;
    if (!/^[a-z0-9-]+$/.test(s.key ?? '') || stepBy.has(s.key)) err(w, 'key is missing, badly formed or used twice');
    stepBy.set(s.key, s);
    const at = STAGES.indexOf(s.stage);
    if (at < 0) err(w, `unknown stage "${s.stage}"`); else if (at < lastStage) err(w, `stage "${s.stage}" comes after a later stage`); else lastStage = at;
    text(s.title, MAX.title, w, 'title');
    for (const r of list(s.range, w)) if (!inside(r, passages)) err(w, 'range lies outside the passage');
    for (const f of s.fill ?? []) {
      if (!FILL.includes(f.kind)) err(w, `unknown fill kind "${f.kind}"`);
      if (!Number.isInteger(f.count) || f.count < 1) err(w, 'fill count must be 1 or more');
      if (f.kind === 'blanks' && !HELP.includes(f.help)) err(w, `blanks need help: ${HELP.join(', ')}`);
      if (f.kind === 'review' && s.stage !== 'check') err(w, 'review fill belongs in the section check');
      if (f.kind === 'who_said' && (d.quotes ?? []).length < f.count) err(w, 'asks for more quotes than there are');
      if (f.kind === 'who_said' && new Set((d.quotes ?? []).map((q) => q.speaker)).size < 2) err(w, 'who_said needs two or more speakers in the section');
    }
  }
  if (steps.filter((s) => s.stage === 'check').length !== 1 || steps.at(-1)?.stage !== 'check') err('steps', 'exactly one check step, the last one');
  if (!steps.some((s) => s.stage === 'know')) err('steps', 'no "know" step');
  if (steps.length !== d.target?.steps) err('steps', `${steps.length} steps, but target.steps is ${d.target?.steps}`);

  // Places in the passage come from the titles of the "know" steps.
  const know = steps.filter((s) => s.stage === 'know');
  if (steps.some((s) => (s.fill ?? []).some((f) => f.kind === 'place')) && know.length < 3) err('steps', '"place" needs three or more know steps');

  // ---- questions ----
  const ids = new Set(), sets = [], perStep = new Map(steps.map((s) => [s.key, []]));
  const count = {}, tiers = { 1: 0, 2: 0, 3: 0 }, covered = new Set();
  let longest = 0, shortest = 0, choices = 0, yes = 0, tf = 0, typed = 0;
  // Runs of six words that are in one version only tie a question to that version.
  const grams = {};
  if (hasText) {
    for (const abbr of have) {
      grams[abbr] = new Set();
      for (const [a, z] of [...passages, ...connected]) for (const v of versesOf(abbr, a, z)) { const t = words(v.text); for (let i = 0; i + 6 <= t.length; i++) grams[abbr].add(t.slice(i, i + 6).join(' ')); }
    }
  }
  const versionBound = (s) => {
    if (!hasText) return null;
    const t = words(s);
    for (let i = 0; i + 6 <= t.length; i++) { const g = t.slice(i, i + 6).join(' '); const has = Object.keys(grams).filter((a) => grams[a].has(g)); if (has.length === 1) return `${has[0]} only: "${g}"`; }
    return null;
  };
  for (const q of d.questions ?? []) {
    const w = `question ${q.id}`;
    if (!/^q\d{3}$/.test(q.id ?? '')) err(w, 'id must look like q001');
    if (ids.has(q.id)) err(w, 'id used twice');
    ids.add(q.id);
    if (!stepBy.has(q.step)) err(w, `step "${q.step}" does not exist`); else perStep.get(q.step).push(q);
    if (!KINDS.includes(q.kind)) { err(w, `unknown kind "${q.kind}"`); continue; }
    count[q.kind] = (count[q.kind] ?? 0) + 1;
    if (![1, 2, 3].includes(q.tier)) err(w, 'tier must be 1, 2 or 3'); else tiers[q.tier]++;
    const stepRange = stepBy.get(q.step)?.range ?? [];
    let anyOut = false;
    for (const r of list(q.verses, w)) {
      if (inside(r, passages)) {
        if (hasText) for (const v of versesOf('KJV', r[0], r[1])) covered.add(v.id);
      } else if (inside(r, connected)) anyOut = true;
      else err(w, `${ref(r[0])} is neither in the passage nor marked as connected`);
    }
    if (stepBy.get(q.step)?.stage === 'know' && !(q.verses ?? []).some((r) => inside(r, stepRange))) err(w, 'no supporting verse lies in its step');
    if (anyOut && !q.show) err(w, 'a question on a connected passage must "show" it');
    if (q.show !== undefined && goodRange(q.show, w)) {
      if (!inside(q.show, passages) && !inside(q.show, connected)) err(w, 'shown verses are neither in the passage nor connected');
      if (hasText && versesOf('KJV', q.show[0], q.show[1]).length > 3) err(w, 'shows more than three verses');
    }
    if (anyOut && stepBy.get(q.step)?.stage !== 'connect') warn(w, 'a connected passage outside a connect step');
    if (q.spare !== undefined && q.spare !== true) err(w, 'spare may only be true');
    text(q.why, MAX.why, w, 'why', 8);

    let key = '';
    if (q.kind === 'truefalse') {
      text(q.say, MAX.say, w, 'say');
      if (typeof q.answer !== 'boolean') err(w, 'answer must be true or false');
      tf++; if (q.answer) yes++;
      if (/\b(not|never|no)\b/i.test(q.say ?? '') && /\b(not|never|no)\b.*\b(not|never|no|nothing)\b/i.test(q.say)) err(w, 'double negative');
      key = q.say;
    } else text(q.ask, MAX.ask, w, 'ask');

    if (q.kind === 'choice') {
      choices++;
      text(q.right, MAX.right, w, 'right');
      if (!Array.isArray(q.wrong) || q.wrong.length !== 3) { err(w, 'needs exactly three wrong choices'); continue; }
      q.wrong.forEach((x) => text(x, MAX.wrong, w, 'wrong choice'));
      const all = [q.right, ...q.wrong].map((x) => words(x).join(' '));
      if (new Set(all).size !== 4) err(w, 'two choices are the same');
      if ([q.right, ...q.wrong].some((x) => /\b(all|none|both) of (these|the above)\b/i.test(x))) err(w, '"all/none of these" is not allowed');
      const lens = q.wrong.map((x) => x.length), avg = lens.reduce((a, b) => a + b, 0) / 3, r = String(q.right).length;
      if (r > Math.max(...lens)) longest++;
      if (r < Math.min(...lens)) shortest++;
      if (r > 14 && r > avg * LENGTH_EDGE) err(w, `right answer (${r}) is much longer than the others (${Math.round(avg)})`);
      if (avg > 14 && r < avg / LENGTH_EDGE) warn(w, `right answer (${r}) is much shorter than the others (${Math.round(avg)})`);
      const inAsk = [...content(q.right)].filter((x) => content(q.ask).has(x) && !q.wrong.some((y) => content(y).has(x)));
      if (inAsk.length) warn(w, `the question already holds a word of the right answer: ${inAsk.join(', ')}`);
      if (q.typed !== undefined) {
        typed++;
        if (!Array.isArray(q.typed) || !q.typed.length) err(w, 'typed must be a list of accepted answers');
        else {
          if (q.typed.some((x) => words(x).length > 5)) err(w, 'a typed answer may have at most five words');
          if (!q.typed.map((x) => words(x).join(' ')).includes(words(q.right).join(' '))) err(w, 'typed must accept the right answer as written');
          for (const x of q.wrong) if (q.typed.map((y) => words(y).join(' ')).includes(words(x).join(' '))) err(w, `typed also accepts the wrong choice "${x}"`);
        }
      }
      key = `${q.ask} ${q.right}`;
    }
    if (q.kind === 'sequence') {
      const it = q.items ?? [];
      if (it.length < 3 || it.length > 5) err(w, 'needs three to five items');
      if (new Set(it.map((x) => words(x.text).join(' '))).size !== it.length) err(w, 'two items are the same');
      it.forEach((x, i) => {
        text(x.text, MAX.item, w, 'item');
        if (!goodRange(x.verses, w)) return;
        if (!inside(x.verses, passages) && !inside(x.verses, connected)) err(w, `item "${x.text}" lies outside the passage`);
        if (i && it[i - 1].verses?.[0] >= x.verses[0]) (q.time ? warn : err)(w, `items "${it[i - 1].text}" and "${x.text}" are not in the order of the text (set "time": true if the text tells them out of order)`);
      });
      key = it.map((x) => x.text).join(' ');
    }
    if (q.kind === 'match') {
      const ps = q.pairs ?? [];
      if (ps.length < 3 || ps.length > 4) err(w, 'needs three or four pairs');
      for (const p of ps) { if (!Array.isArray(p) || p.length !== 2) { err(w, 'a pair is [left, right]'); continue; } text(p[0], MAX.left, w, 'left side'); text(p[1], MAX.pair, w, 'right side'); }
      for (const side of [0, 1]) if (new Set(ps.map((p) => words(p?.[side]).join(' '))).size !== ps.length) err(w, 'the same text appears twice on one side, so more than one match is right');
      key = ps.flat().join(' ');
    }
    for (const s of [q.ask, q.say, q.right, ...(q.wrong ?? []), ...(q.items ?? []).map((x) => x.text), ...(q.pairs ?? []).flat()]) { const b = s && versionBound(s); if (b) warn(w, `wording tied to one version (${b})`); }
    const set = content(key);
    for (const o of sets) {
      if (o.kind !== q.kind) continue;
      const sim = overlap(set, o.set);
      const sameAnswer = q.kind !== 'choice' || words(q.right).join(' ') === words(o.right).join(' ');
      if (sim >= DUPLICATE && sameAnswer) err(w, `repeats question ${o.id}`);
      else if (sim >= NEAR) warn(w, `is close to question ${o.id}`);
    }
    sets.push({ id: q.id, kind: q.kind, set, right: q.right });
  }

  // ---- whole file ----
  const authored = (d.questions ?? []).filter((q) => !q.spare).length; // spares are asked in replays only
  let generated = 0, seconds = 0, madeOfBank = 0;
  const rows = [];
  const perStepStats = [];
  for (const s of steps) {
    const own = perStep.get(s.key).filter((q) => !q.spare), fill = s.fill ?? [];
    const gen = fill.reduce((a, f) => a + (f.count || 0), 0);
    const sec = own.reduce((a, q) => a + (SECONDS[q.kind] ?? 25), 0) + fill.reduce((a, f) => a + f.count * (SECONDS[f.kind === 'blanks' ? `blanks_${f.help}` : f.kind] ?? 25), 0);
    generated += gen; seconds += sec;
    madeOfBank += fill.filter((f) => f.kind !== 'review').reduce((a, f) => a + (f.count || 0), 0);
    perStepStats.push({ key: s.key, stage: s.stage, written: own.length, made: gen, seconds: sec });
    const n = own.length + gen, [lo, hi] = s.stage === 'verses' ? VERSE_STEP_Q : STEP_Q;
    if (n < lo || n > hi) err(`step ${s.key}`, `${n} questions; ${lo} to ${hi} are wanted`);
    if (sec < STEP_SECONDS[0] || sec > STEP_SECONDS[1]) warn(`step ${s.key}`, `about ${Math.round(sec / 6) / 10} minutes; 3.5 to 7 are wanted`);
    if (s.stage !== 'verses' && own.length && new Set([...own.map((q) => q.kind), ...fill.map((f) => f.kind)]).size < 3) warn(`step ${s.key}`, 'fewer than three kinds of question');
    // Blanks need enough different verses: each verse once per level of help.
    if (hasText) {
      for (const f of fill.filter((x) => x.kind === 'blanks')) {
        const pool = (f.from === 'key' ? d.keyVerses : s.range) ?? [];
        const usable = new Set(pool.flatMap(([a, z]) => versesOf('KJV', a, z).filter((v) => words(v.text).length >= 6 && !(d.noBlank ?? []).some(([x, y]) => v.id >= x && v.id <= y)).map((v) => v.id))).size;
        if (usable < f.count) err(`step ${s.key}`, `${f.count} blanks (${f.help}) but only ${usable} usable verses`);
        if (f.help === 'verse') {
          const short = pool.flatMap(([a, z]) => versesOf('KJV', a, z)).filter((v) => words(v.text).length <= 25).length;
          if (short < f.count) err(`step ${s.key}`, `${f.count} whole verses but only ${short} have 25 words or fewer`);
        }
      }
    }
    rows.push(`  ${String(s.key).padEnd(12)} ${String(s.stage).padEnd(10)} ${String(own.length).padStart(3)} written ${String(gen).padStart(3)} made  ${(sec / 60).toFixed(1).padStart(4)} min`);
  }
  if (choices && longest / choices > LONGEST_SHARE) err('questions', `the right choice is the longest in ${longest} of ${choices}; at most ${Math.round(LONGEST_SHARE * 100)}% is allowed`);
  if (choices && shortest / choices > LONGEST_SHARE) warn('questions', `the right choice is the shortest in ${shortest} of ${choices}`);
  if (tf >= 6 && (yes / tf < 0.4 || yes / tf > 0.6)) err('questions', `${yes} of ${tf} statements are true; keep it between 40% and 60%`);
  if (authored && tf / authored > 0.35) warn('questions', `${tf} of ${authored} are true or false; keep it to a third`);
  if (authored && typed / authored < 0.1) warn('questions', `only ${typed} questions have typed answers; aim for one in ten or more`);
  if (authored && tiers[1] / authored > 0.65) warn('questions', 'over 65% are tier 1; add harder ones');
  const minutes = seconds / 60; // first tries only; missed questions that return add about a tenth
  if (d.target?.minutes && Math.abs(minutes - d.target.minutes) / d.target.minutes > 0.2) warn('target', `about ${Math.round(minutes)} minutes; the target is ${d.target.minutes}`);
  if (hasText) {
    const all = passages.flatMap(([a, z]) => versesOf('KJV', a, z).map((v) => v.id));
    const bare = all.filter((id) => !covered.has(id));
    if (bare.length && verseCount < 120) // a long passage or an overview cannot ask about every verse
      (bare.length / all.length > 0.15 ? warn : (w, m) => rows.push(`  note: ${m}`))('coverage', `no written question on ${bare.length} of ${all.length} verses: ${bare.slice(0, 12).map(ref).join(', ')}${bare.length > 12 ? ' ...' : ''}`);
  }

  const lines = [
    `${d.badge}/${d.section}: "${d.title}", ${hasText ? verseCount : '?'} verses`,
    `  ${steps.length} steps, ${authored + generated} questions (${authored} written, ${generated} made from the Bible text), about ${Math.round(minutes)} minutes (target ${d.target?.minutes})`,
    `  kinds: ${Object.entries(count).map(([k, n]) => `${k} ${n}`).join(', ')}; tiers: ${tiers[1]}/${tiers[2]}/${tiers[3]}; true ${yes} of ${tf}; typed ${typed}; right choice longest in ${longest}, shortest in ${shortest}, of ${choices}`,
    ...rows,
  ];
  if (!hasText) lines.push('  note: no Bible text was given, so these were not checked: that verses exist, quote wording, wording tied to one version, usable verses for blanks, coverage');
  Object.assign(stats, { steps: steps.length, written: authored, spare: (d.questions ?? []).length - authored, made: generated, madeFromBank: madeOfBank, minutes, verseCount, perStep: perStepStats });
  return { errors, warnings, lines, stats };
}
