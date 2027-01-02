import type { ISql } from '../Core/ISql';
import type { BadgeCatalog, BlankMark, CatalogEntry, EntryType, ExploreArt, ExploreBadge, ExploreEmblem, ExploreQuote, ExploreStrings, ListItem, SectionBlanks, SectionContent, SectionList, SectionTopic, StepRecipe, WrittenBody, WrittenData, WrittenQuestion } from '../../Explore/content';
import { ENTRY_TYPES, STEP_RECIPES } from '../../Explore/content';
import type { AfterDef, BadgeDef, GroupDef, LevelNo, PointDef, SectionDef, SlipSize, StageDef, StepDef, VerseRange } from '../../Explore/types';
import { STEP_STAGES } from '../../Explore/types';
import type { ExploreModuleInfo, IExploreRepository } from './IExploreRepository';

interface BadgeRow {
  badge_key: string; version: number; sort_order: number; books: string; difficulty: string | null; art_key: string;
  review_questions: number; review_pass: number;
  /** Only in a module of schema 0.3.0 or later. */
  options?: string | null;
}

function parseJson(raw: string | null): unknown {
  if (raw === null || raw === '') return undefined;
  try { return JSON.parse(raw) as unknown; } catch { return undefined; }
}

function parseOptions(raw: string | null): Record<string, unknown> | undefined {
  const v = parseJson(raw);
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** A range stored as `[start, end]` (or `{start, end}`), read as the rules' own {@link VerseRange}. */
function toRange(v: unknown): VerseRange | undefined {
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number') return { start: v[0], end: v[1] };
  if (v && typeof v === 'object') {
    const o = v as { start?: unknown; end?: unknown };
    if (typeof o.start === 'number' && typeof o.end === 'number') return { start: o.start, end: o.end };
  }
  return undefined;
}

function toRanges(v: unknown): VerseRange[] {
  return Array.isArray(v) ? v.map(toRange).filter((r): r is VerseRange => r !== undefined) : [];
}

const isRecipe = (v: unknown): v is StepRecipe => typeof v === 'string' && (STEP_RECIPES as readonly string[]).includes(v);

/** A classification (`sort`): a card of an unknown part is left out. */
function toSort(raw: unknown): WrittenData['sort'] {
  const o = raw as { bins?: unknown; items?: unknown } | undefined;
  if (!o || !Array.isArray(o.bins) || !Array.isArray(o.items)) return undefined;
  const bins = o.bins.filter((b): b is string => typeof b === 'string');
  const items = (o.items as Array<{ key?: unknown; in?: unknown; verses?: unknown } | null>).flatMap((x) =>
    (x && typeof x.key === 'string' && typeof x.in === 'string' && bins.includes(x.in) ? [{ key: x.key, in: x.in, verses: toRanges(x.verses) }] : []));
  return { bins, items };
}

function toData(raw: string): WrittenData {
  const o = (parseJson(raw) ?? {}) as Record<string, unknown>;
  const show = toRange(o.show);
  const itemVerses = Array.isArray(o.itemVerses) ? toRanges(o.itemVerses) : undefined;
  const sort = toSort(o.sort);
  return {
    verses: toRanges(o.verses),
    ...(show ? { show } : {}),
    ...(typeof o.answer === 'boolean' ? { answer: o.answer } : {}),
    ...(itemVerses ? { itemVerses } : {}),
    ...(o.time === true ? { time: true } : {}),
    ...(o.explain === true ? { explain: true } : {}),
    ...(sort ? { sort } : {}),
  };
}

const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

/** `options.slips` of a badge: a whole size or none (the app's default). */
function toSlipSize(raw: string | null | undefined): SlipSize | undefined {
  const o = parseOptions(raw ?? null);
  const s = o?.slips as { single?: unknown; words?: unknown } | undefined;
  return s && posInt(s.single) && posInt(s.words) ? { single: s.single, words: s.words } : undefined;
}

/** Marks stored as `[at, "word", weight]`; anything else is dropped. */
function toMarks(raw: string): BlankMark[] {
  const v = parseJson(raw);
  if (!Array.isArray(v)) return [];
  const out: BlankMark[] = [];
  for (const m of v) {
    if (Array.isArray(m) && typeof m[0] === 'number' && Number.isInteger(m[0]) && m[0] >= 0 && typeof m[1] === 'string' && m[1] !== '' && (m[2] === 1 || m[2] === 2 || m[2] === 3)) {
      out.push({ at: m[0], word: m[1], weight: m[2], ...(typeof m[3] === 'string' && m[3] !== '' ? { alts: m[3] } : {}) });
    }
  }
  return out;
}

function toKeys(raw: string): string[] {
  const v = parseJson(raw);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function toIds(raw: string | null): number[] {
  const v = parseJson(raw);
  return Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
}

function toBody(raw: string): WrittenBody | undefined {
  const o = parseJson(raw);
  return o && typeof o === 'object' && !Array.isArray(o) && typeof (o as { why?: unknown }).why === 'string' ? (o as WrittenBody) : undefined;
}

/** What this module's schema has. Modules built before round 2 lack the step tables and columns; they read as before. */
interface Capabilities {
  steps: boolean;
  questions: boolean;
  reviewStages: boolean;
  sectionColumns: boolean;
  quoteWhole: boolean;
  /** `explore_step.recipe`. */
  recipe: boolean;
  /** `explore_step.was` and `explore_item.part_key`. */
  was: boolean;
  parts: boolean;
  /** `explore_item` and `explore_section.list_type`. */
  list: boolean;
  /** `explore_entry` and `explore_entry_form`. */
  catalog: boolean;
  /** `explore_badge.options`. */
  badgeOptions: boolean;
  /** `explore_blank_bible` and `explore_blank`. */
  blanks: boolean;
  /** `explore_topic`. */
  topics: boolean;
}

/** `lang`, then its base language ('pt-BR' -> 'pt'). Lower-cased compare; never another language. */
export function languageChain(lang: string): string[] {
  const l = lang.trim();
  const base = l.split(/[-_]/)[0] ?? l;
  return base.toLowerCase() === l.toLowerCase() ? [l] : [l, base];
}

/** The `explore_*` tables mapped onto the rules' own types. Read-only. */
export class ExploreRepository implements IExploreRepository {
  private caps?: Capabilities;
  private stepsPresent?: boolean;

  constructor(private readonly sql: ISql) {}

  private capabilities(): Capabilities {
    if (this.caps) return this.caps;
    const tables = new Set(this.sql.queryAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
    const columns = (table: string) => new Set(this.sql.queryAll<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`).map((r) => r.name));
    const sec = tables.has('explore_section') ? columns('explore_section') : new Set<string>();
    const stepCols = tables.has('explore_step') ? columns('explore_step') : new Set<string>();
    this.caps = {
      steps: tables.has('explore_step'),
      questions: tables.has('explore_question') && tables.has('explore_question_text'),
      reviewStages: tables.has('explore_review_stage'),
      sectionColumns: sec.has('minutes') && sec.has('review_minutes') && sec.has('revision'),
      quoteWhole: tables.has('explore_quote') && columns('explore_quote').has('whole'),
      recipe: stepCols.has('recipe'),
      was: stepCols.has('was'),
      parts: tables.has('explore_item') && columns('explore_item').has('part_key'),
      list: tables.has('explore_item') && sec.has('list_type'),
      catalog: tables.has('explore_entry') && tables.has('explore_entry_form'),
      badgeOptions: tables.has('explore_badge') && columns('explore_badge').has('options'),
      blanks: tables.has('explore_blank_bible') && tables.has('explore_blank'),
      topics: tables.has('explore_topic'),
    };
    return this.caps;
  }

  getInfo(): ExploreModuleInfo {
    const r = this.sql.queryOne<{ module_uuid: string; full_name: string; abbreviation: string | null; content_version: string | null }>(
      'SELECT module_uuid, full_name, abbreviation, content_version FROM module_info WHERE info_id = 1');
    return {
      uuid: r?.module_uuid ?? '', name: r?.full_name ?? 'Explore',
      ...(r?.abbreviation ? { abbreviation: r.abbreviation } : {}),
      ...(r?.content_version ? { version: r.content_version } : {}),
    };
  }

  getBadges(lang: string): ExploreBadge[] {
    const rows = this.sql.queryAll<BadgeRow>('SELECT * FROM explore_badge ORDER BY sort_order, badge_key');
    return rows.map((r) => this.build(r, lang));
  }

  getBadge(badgeKey: string, lang: string): ExploreBadge | null {
    const r = this.sql.queryOne<BadgeRow>('SELECT * FROM explore_badge WHERE badge_key = ?', [badgeKey]);
    return r ? this.build(r, lang) : null;
  }

  getArt(artKey: string, size: number): ExploreArt | null {
    const r = this.sql.queryOne<{ mime: string; data: Uint8Array }>('SELECT mime, data FROM explore_art WHERE art_key = ? AND size = ?', [artKey, size]);
    return r ? { mime: r.mime, data: new Uint8Array(r.data) } : null;
  }

  getArtSizes(artKey: string): number[] {
    return this.sql.queryAll<{ size: number }>('SELECT size FROM explore_art WHERE art_key = ? ORDER BY size', [artKey]).map((r) => r.size);
  }

  getQuotes(badgeKey: string): ExploreQuote[] {
    return this.quotesOf(badgeKey);
  }

  private quotesOf(badgeKey: string, sectionKey?: string): ExploreQuote[] {
    const whole = this.capabilities().quoteWhole ? ', whole' : '';
    const where = sectionKey === undefined ? 'badge_key = ?' : 'badge_key = ? AND section_key = ?';
    const params = sectionKey === undefined ? [badgeKey] : [badgeKey, sectionKey];
    const quotes = this.sql.queryAll<{ section_key: string; quote_key: string; verse_id: number; speaker_key: string; whole?: number }>(
      `SELECT section_key, quote_key, verse_id, speaker_key${whole} FROM explore_quote WHERE ${where} ORDER BY section_key, quote_key`, params);
    const texts = this.sql.queryAll<{ section_key: string; quote_key: string; bible_uuid: string; text: string }>(
      `SELECT section_key, quote_key, bible_uuid, text FROM explore_quote_text WHERE ${where}`, params);
    return quotes.map((q) => ({
      key: q.quote_key, section: q.section_key, verseId: q.verse_id, speaker: q.speaker_key,
      texts: Object.fromEntries(texts.filter((t) => t.section_key === q.section_key && t.quote_key === q.quote_key).map((t) => [t.bible_uuid, t.text])),
      ...(q.whole === 1 ? { whole: true } : {}),
    }));
  }

  getSection(badgeKey: string, sectionKey: string, lang: string): SectionContent | null {
    const caps = this.capabilities();
    const sec = this.sql.queryOne<{ revision?: number }>(
      `SELECT ${caps.sectionColumns ? 'revision' : '1 AS revision'} FROM explore_section WHERE badge_key = ? AND section_key = ?`, [badgeKey, sectionKey]);
    if (!sec) return null;
    const steps = caps.steps
      ? this.sql.queryAll<{ step_key: string; stage: string; recipe?: string | null }>(
        `SELECT step_key, stage${caps.recipe ? ', recipe' : ''} FROM explore_step WHERE badge_key = ? AND section_key = ? ORDER BY sort_order`, [badgeKey, sectionKey])
          .filter((r) => (STEP_STAGES as readonly string[]).includes(r.stage))
          .map((r) => ({ key: r.step_key, stage: r.stage as (typeof STEP_STAGES)[number], ...(isRecipe(r.recipe) ? { recipe: r.recipe } : {}) }))
      : [];
    const list = this.listOf(badgeKey, sectionKey, lang);
    const questions: WrittenQuestion[] = [];
    if (caps.questions) {
      const chain = languageChain(lang);
      const rank = (l: string) => chain.findIndex((c) => c.toLowerCase() === l.toLowerCase());
      const best = new Map<string, { rank: number; body: string }>();
      for (const t of this.sql.queryAll<{ question_key: string; lang: string; body: string }>(
        'SELECT question_key, lang, body FROM explore_question_text WHERE badge_key = ? AND section_key = ?', [badgeKey, sectionKey])) {
        const k = rank(t.lang);
        const cur = best.get(t.question_key);
        if (k >= 0 && (!cur || k < cur.rank)) best.set(t.question_key, { rank: k, body: t.body });
      }
      for (const q of this.sql.queryAll<{ question_key: string; step_key: string; kind: string; tier: number; sort_order: number; spare: number; data: string }>(
        'SELECT question_key, step_key, kind, tier, sort_order, spare, data FROM explore_question WHERE badge_key = ? AND section_key = ? ORDER BY sort_order, question_key', [badgeKey, sectionKey])) {
        const body = best.has(q.question_key) ? toBody(best.get(q.question_key)!.body) : undefined;
        questions.push({
          key: q.question_key, step: q.step_key, kind: q.kind, tier: q.tier, sortOrder: q.sort_order, spare: q.spare === 1,
          data: toData(q.data), ...(body ? { body } : {}),
        });
      }
    }
    const blanks = this.blanksOf(badgeKey, sectionKey, lang);
    const topics = this.topicsOf(badgeKey, sectionKey, lang);
    return {
      badge: badgeKey, section: sectionKey, revision: sec.revision ?? 1, steps, ...(list ? { list } : {}), questions, quotes: this.quotesOf(badgeKey, sectionKey),
      ...(blanks ? { blanks } : {}), ...(topics ? { topics } : {}),
    };
  }

  /**
   * The section's blankable words in the official Bible version of `lang` (else of its base language): the first
   * `explore_blank_bible` row. Absent when the language has no official version or the section has no marks in it.
   */
  private blanksOf(badgeKey: string, sectionKey: string, lang: string): SectionBlanks | undefined {
    if (!this.capabilities().blanks) return undefined;
    for (const l of languageChain(lang)) {
      const bible = this.sql.queryOne<{ bible_uuid: string; abbreviation: string }>(
        'SELECT bible_uuid, abbreviation FROM explore_blank_bible WHERE badge_key = ? AND lower(lang) = lower(?) ORDER BY sort_order, bible_uuid LIMIT 1', [badgeKey, l]);
      if (!bible) continue;
      const verses: Record<number, BlankMark[]> = {};
      const slips: Record<number, number[]> = {};
      for (const r of this.sql.queryAll<{ verse_id: number; marks: string; slips: string | null }>(
        'SELECT verse_id, marks, slips FROM explore_blank WHERE badge_key = ? AND section_key = ? AND bible_uuid = ? ORDER BY verse_id', [badgeKey, sectionKey, bible.bible_uuid])) {
        const marks = toMarks(r.marks);
        if (marks.length) verses[r.verse_id] = marks;
        if (r.slips !== null) slips[r.verse_id] = toIds(r.slips).filter((n) => Number.isInteger(n) && n > 0);
      }
      if (Object.keys(verses).length === 0 && Object.keys(slips).length === 0) return undefined;
      return { bibleUuid: bible.bible_uuid, bible: bible.abbreviation, verses, ...(Object.keys(slips).length ? { slips } : {}) };
    }
    return undefined;
  }

  /** The section's topics; a topic's text is the language asked, then its base language, else absent (the topic is then not used). */
  private topicsOf(badgeKey: string, sectionKey: string, lang: string): SectionTopic[] | undefined {
    if (!this.capabilities().topics) return undefined;
    const rows = this.sql.queryAll<{ topic_key: string; sort_order: number; verses: string; also: string }>(
      'SELECT topic_key, sort_order, verses, also FROM explore_topic WHERE badge_key = ? AND section_key = ? ORDER BY sort_order, topic_key', [badgeKey, sectionKey]);
    if (rows.length === 0) return undefined;
    const best = this.sectionStrings(badgeKey, sectionKey, 'topic', lang);
    const reasons = this.sectionStrings(badgeKey, sectionKey, 'topic', lang, 'why');
    return rows.map((r) => {
      const text = best.get(r.topic_key), verses = toIds(r.verses);
      const why = Object.fromEntries(verses.flatMap((v) => { const w = reasons.get(`${r.topic_key}/${v}`); return w ? [[v, w]] : []; }));
      return { key: r.topic_key, sortOrder: r.sort_order, ...(text !== undefined ? { text } : {}), verses, also: toIds(r.also), ...(Object.keys(why).length ? { why } : {}) };
    });
  }

  /** The section's ordered list with its words in the language asked (then its base language); absent when any line has none. */
  private listOf(badgeKey: string, sectionKey: string, lang: string): SectionList | undefined {
    if (!this.capabilities().list) return undefined;
    const head = this.sql.queryOne<{ list_type: string | null }>('SELECT list_type FROM explore_section WHERE badge_key = ? AND section_key = ?', [badgeKey, sectionKey]);
    if (head?.list_type !== 'events' && head?.list_type !== 'thoughts') return undefined;
    const parts = this.capabilities().parts;
    const rows = this.sql.queryAll<{ item_key: string; sort_order: number; verse_start: number; verse_end: number; unordered: number; part_key?: string | null }>(
      `SELECT item_key, sort_order, verse_start, verse_end, unordered${parts ? ', part_key' : ''} FROM explore_item WHERE badge_key = ? AND section_key = ? ORDER BY sort_order`, [badgeKey, sectionKey]);
    if (rows.length === 0) return undefined;
    const best = this.sectionStrings(badgeKey, sectionKey, 'item', lang);
    const items: ListItem[] = [];
    for (const r of rows) {
      const text = best.get(r.item_key);
      if (text === undefined) return undefined; // a list in part is no list
      items.push({ key: r.item_key, sortOrder: r.sort_order, verseStart: r.verse_start, verseEnd: r.verse_end, unordered: r.unordered === 1, text, ...(r.part_key ? { group: r.part_key } : {}) });
    }
    // The parts in the order of their lines; all of them have titles in the language, or the outline has none.
    const titles = this.sectionStrings(badgeKey, sectionKey, 'part', lang);
    const keys = [...new Set(items.map((i) => i.group).filter((g): g is string => !!g))];
    if (keys.length === 0 || keys.some((k) => !titles.has(k))) return { type: head.list_type, items };
    return { type: head.list_type, items, groups: keys.map((key) => ({ key, title: titles.get(key)! })) };
  }

  /** Titles (or another field) of a scope's items of one section (`section_key/item`), by item, in the language asked, else its base language. */
  private sectionStrings(badgeKey: string, sectionKey: string, scope: 'item' | 'part' | 'topic', lang: string, field: 'title' | 'why' = 'title'): Map<string, string> {
    const chain = languageChain(lang);
    const rank = (l: string) => chain.findIndex((c) => c.toLowerCase() === l.toLowerCase());
    const prefix = `${sectionKey}/`;
    const best = new Map<string, { rank: number; text: string }>();
    for (const t of this.sql.queryAll<{ item: string; lang: string; text: string }>(
      "SELECT item, lang, text FROM explore_string WHERE badge_key = ? AND scope = ? AND field = ? AND item LIKE ?", [badgeKey, scope, field, `${prefix}%`])) {
      const k = rank(t.lang);
      const key = t.item.startsWith(prefix) ? t.item.slice(prefix.length) : '';
      const cur = best.get(key);
      if (k >= 0 && key !== '' && (!cur || k < cur.rank)) best.set(key, { rank: k, text: t.text });
    }
    return new Map([...best].map(([k, v]) => [k, v.text]));
  }

  /**
   * A badge's catalog: its entries with the forms they have in the Bible module `bibleUuid` (every module's forms when
   * it is omitted), names in `lang` (then its base language), and the catalog quotes with their spoken words. Null when
   * the module has no such badge. An entry's name is absent when the language has none.
   */
  getCatalog(badgeKey: string, lang: string, bibleUuid?: string): BadgeCatalog | null {
    if (!this.sql.queryOne('SELECT 1 AS n FROM explore_badge WHERE badge_key = ?', [badgeKey])) return null;
    if (!this.capabilities().catalog) return { badge: badgeKey, entries: [], quotes: [] };
    const chain = languageChain(lang);
    const rank = (l: string) => chain.findIndex((c) => c.toLowerCase() === l.toLowerCase());
    const names = new Map<string, { rank: number; text: string }>();
    for (const t of this.sql.queryAll<{ item: string; lang: string; text: string }>(
      "SELECT item, lang, text FROM explore_string WHERE badge_key = ? AND scope = 'person' AND field = 'title'", [badgeKey])) {
      const k = rank(t.lang);
      const cur = names.get(t.item);
      if (k >= 0 && (!cur || k < cur.rank)) names.set(t.item, { rank: k, text: t.text });
    }
    const forms = new Map<string, Record<string, string[]>>();
    for (const f of this.sql.queryAll<{ entry_key: string; bible_uuid: string; forms: string }>(
      bibleUuid === undefined
        ? 'SELECT entry_key, bible_uuid, forms FROM explore_entry_form WHERE badge_key = ?'
        : 'SELECT entry_key, bible_uuid, forms FROM explore_entry_form WHERE badge_key = ? AND bible_uuid = ?',
      bibleUuid === undefined ? [badgeKey] : [badgeKey, bibleUuid])) {
      const v = parseJson(f.forms);
      if (Array.isArray(v)) (forms.get(f.entry_key) ?? forms.set(f.entry_key, {}).get(f.entry_key)!)[f.bible_uuid] = v.filter((x): x is string => typeof x === 'string');
    }
    const entries: CatalogEntry[] = [];
    for (const r of this.sql.queryAll<{ entry_key: string; type: string; group_key: string; data: string; verses: string }>(
      'SELECT entry_key, type, group_key, data, verses FROM explore_entry WHERE badge_key = ? ORDER BY rowid', [badgeKey])) {
      if (!(ENTRY_TYPES as readonly string[]).includes(r.type)) continue;
      const data = (parseJson(r.data) ?? {}) as Record<string, unknown>;
      const verses = parseJson(r.verses);
      const name = names.get(r.entry_key)?.text;
      entries.push({
        key: r.entry_key, type: r.type as EntryType, group: r.group_key,
        ...(typeof data.also === 'string' ? { also: data.also } : {}),
        ...(typeof data.same === 'string' ? { same: data.same } : {}),
        ...(Array.isArray(data.kin) ? { kin: data.kin.filter((k): k is string => typeof k === 'string') } : {}),
        ...(data.quiet === true ? { quiet: true } : {}),
        ...(typeof data.value === 'number' ? { value: data.value } : {}),
        verses: Array.isArray(verses) ? verses.filter((v): v is number => typeof v === 'number') : [],
        ...(name !== undefined ? { name } : {}),
        forms: forms.get(r.entry_key) ?? {},
      });
    }
    const quotes = this.quotesOf(badgeKey, '').map((q) => (bibleUuid === undefined ? q : { ...q, texts: Object.fromEntries(Object.entries(q.texts).filter(([u]) => u === bibleUuid)) }));
    return { badge: badgeKey, entries, quotes };
  }

  hasSteps(): boolean {
    if (this.stepsPresent !== undefined) return this.stepsPresent;
    this.stepsPresent = this.capabilities().steps && this.sql.queryOne<{ n: number }>('SELECT 1 AS n FROM explore_step LIMIT 1') !== undefined;
    return this.stepsPresent;
  }

  private build(r: BadgeRow, lang: string): ExploreBadge {
    const key = r.badge_key;
    const q = <T>(sql: string) => this.sql.queryAll<T>(sql, [key]);
    const groupRows = q<{ group_key: string; sort_order: number }>('SELECT group_key, sort_order FROM explore_group WHERE badge_key = ? ORDER BY sort_order, group_key');
    const levelRows = q<{ level: number; electives: number; review_questions: number | null; review_pass: number | null; emblem_art_key: string | null; emblem_x: number | null; emblem_y: number | null }>(
      'SELECT level, electives, review_questions, review_pass, emblem_art_key, emblem_x, emblem_y FROM explore_level WHERE badge_key = ? ORDER BY level');
    const levelGroups = q<{ level: number; group_key: string; minimum: number }>('SELECT level, group_key, minimum FROM explore_level_group WHERE badge_key = ?');
    const caps = this.capabilities();
    const sectionRows = q<{ section_key: string; group_key: string; sort_order: number; required: number; review_questions: number | null; review_pass: number | null; minutes?: number | null; review_minutes?: number | null; revision?: number }>(
      `SELECT section_key, group_key, sort_order, required, review_questions, review_pass${caps.sectionColumns ? ', minutes, review_minutes, revision' : ''} FROM explore_section WHERE badge_key = ? ORDER BY sort_order, section_key`);
    // Steps carry no questions: /badges stays small. Their titles come with the strings.
    const stepRows = caps.steps
      ? q<{ section_key: string; step_key: string; stage: string; sort_order: number; ranges: string | null; recipe?: string | null; was?: string | null }>(
        `SELECT section_key, step_key, stage, sort_order, ranges${caps.recipe ? ', recipe' : ''}${caps.was ? ', was' : ''} FROM explore_step WHERE badge_key = ? ORDER BY section_key, sort_order, step_key`)
      : [];
    const stageRows = caps.reviewStages
      ? q<{ level: number; stage: number; minutes: number; mix: string; help: string; needs_reviews: number; gap_days: number }>(
        'SELECT level, stage, minutes, mix, help, needs_reviews, gap_days FROM explore_review_stage WHERE badge_key = ? ORDER BY level, stage')
      : [];
    const afterRows = q<{ section_key: string; after_key: string; locked: number }>('SELECT section_key, after_key, locked FROM explore_after WHERE badge_key = ?');
    const rangeRows = q<{ section_key: string; role: string; verse_start: number; verse_end: number }>(
      'SELECT section_key, role, verse_start, verse_end FROM explore_range WHERE badge_key = ? ORDER BY section_key, role, sort_order');
    const pointRows = q<{ section_key: string; point_key: string; verse_start: number; verse_end: number }>(
      'SELECT section_key, point_key, verse_start, verse_end FROM explore_point WHERE badge_key = ? ORDER BY section_key, sort_order');
    const activityRows = q<{ section_key: string; activity_key: string; kind: string; sort_order: number; options: string | null }>(
      'SELECT section_key, activity_key, kind, sort_order, options FROM explore_activity WHERE badge_key = ? ORDER BY section_key, sort_order, activity_key');
    const requires = q<{ requires_key: string }>('SELECT requires_key FROM explore_requires WHERE badge_key = ? ORDER BY requires_key').map((x) => x.requires_key);

    const groups: GroupDef[] = groupRows.map((g) => ({
      key: g.group_key, sortOrder: g.sort_order,
      minimum: Object.fromEntries(levelGroups.filter((lg) => lg.group_key === g.group_key).map((lg) => [lg.level, lg.minimum])) as GroupDef['minimum'],
    }));
    const rangeOf = (x: { verse_start: number; verse_end: number }): VerseRange => ({ start: x.verse_start, end: x.verse_end });
    const sections: SectionDef[] = sectionRows.map((s) => {
      const ranges = (role: string) => rangeRows.filter((x) => x.section_key === s.section_key && x.role === role).map(rangeOf);
      const after: AfterDef[] = afterRows.filter((a) => a.section_key === s.section_key).map((a) => ({ section: a.after_key, locked: a.locked === 1 }));
      const points: PointDef[] = pointRows.filter((p) => p.section_key === s.section_key).map((p) => ({ key: p.point_key, range: rangeOf(p) }));
      const reading = ranges('reading');
      const noBlank = ranges('no_blank');
      const noPlace = ranges('no_place');
      const noOrder = ranges('no_order');
      const connected = ranges('connected');
      // A step with no ranges (NULL) covers the whole passage.
      const steps: StepDef[] = stepRows.filter((x) => x.section_key === s.section_key && (STEP_STAGES as readonly string[]).includes(x.stage)).map((x) => ({
        key: x.step_key, stage: x.stage as StepDef['stage'], sortOrder: x.sort_order,
        ranges: x.ranges === null ? ranges('passage') : toRanges(parseJson(x.ranges)), fill: [], ...(isRecipe(x.recipe) ? { recipe: x.recipe } : {}), ...(x.was ? { was: toKeys(x.was) } : {}),
      }));
      return {
        key: s.section_key, required: s.required === 1, group: s.group_key, sortOrder: s.sort_order,
        ranges: ranges('passage'), keyVerses: ranges('key'),
        ...(reading.length ? { reading } : {}), ...(noBlank.length ? { noBlank } : {}), ...(noPlace.length ? { noPlace } : {}), ...(noOrder.length ? { noOrder } : {}),
        points, after,
        activities: activityRows.filter((a) => a.section_key === s.section_key).map((a) => {
          const options = parseOptions(a.options);
          return { key: a.activity_key, kind: a.kind, sortOrder: a.sort_order, ...(options ? { options } : {}) };
        }),
        ...(s.review_questions !== null ? { review: { questions: s.review_questions, correct: s.review_pass ?? 0 } } : {}),
        ...(steps.length ? { steps } : {}),
        ...(typeof s.minutes === 'number' ? { minutes: s.minutes } : {}),
        ...(typeof s.review_minutes === 'number' ? { reviewMinutes: s.review_minutes } : {}),
        ...(typeof s.revision === 'number' && steps.length ? { revision: s.revision } : {}),
        ...(connected.length ? { connected } : {}),
      };
    });
    const slipSize = caps.badgeOptions ? toSlipSize(r.options) : undefined;
    const def: BadgeDef = {
      key, version: r.version, questions: r.review_questions, pass: r.review_pass, groups, sections,
      ...(slipSize ? { slips: slipSize } : {}),
      levels: levelRows.map((l) => {
        const stages: StageDef[] = stageRows.filter((x) => x.level === l.level).map((x) => ({
          stage: x.stage, minutes: x.minutes, mix: x.mix as StageDef['mix'], help: x.help as StageDef['help'], needsReviews: x.needs_reviews, gapDays: x.gap_days,
        }));
        return {
          level: l.level as LevelNo, electives: l.electives,
          ...(l.review_questions !== null ? { questions: l.review_questions, pass: l.review_pass ?? undefined } : {}),
          ...(stages.length ? { stages } : {}),
        };
      }),
    };
    const emblems: ExploreEmblem[] = levelRows
      .filter((l) => l.emblem_art_key !== null && l.emblem_x !== null && l.emblem_y !== null)
      .map((l) => ({ level: l.level as LevelNo, artKey: l.emblem_art_key!, x: l.emblem_x!, y: l.emblem_y! }));
    const books = parseJson(r.books);
    return {
      def, books: Array.isArray(books) ? books.filter((b): b is number => typeof b === 'number') : [],
      ...(r.difficulty ? { difficulty: r.difficulty } : {}),
      sortOrder: r.sort_order, artKey: r.art_key, emblems, requires,
      strings: this.strings(key, lang), moduleUuid: this.getInfo().uuid,
    };
  }

  private strings(badge: string, lang: string): ExploreStrings {
    const chain = languageChain(lang);
    // The badge's own strings only: a list line is read with its section, an entry's name with the catalog, so /badges stays small.
    // The words of the few lines chosen as points (explore_point) and of the speakers of quotes stay.
    const rows = this.sql.queryAll<{ lang: string; scope: string; item: string; field: string; text: string }>(
      `SELECT lang, scope, item, field, text FROM explore_string WHERE badge_key = ? AND (scope NOT IN ('item', 'person')
         OR (scope = 'item' AND item IN (SELECT section_key || '/' || point_key FROM explore_point WHERE badge_key = ?))
         OR (scope = 'person' AND item IN (SELECT speaker_key FROM explore_quote WHERE badge_key = ?)))`, [badge, badge, badge]);
    const rank = (l: string) => chain.findIndex((c) => c.toLowerCase() === l.toLowerCase());
    const best = new Map<string, { rank: number; text: string }>();
    for (const r of rows) {
      const k = rank(r.lang);
      if (k < 0) continue;
      const id = `${r.scope}\n${r.item}\n${r.field}`;
      const cur = best.get(id);
      if (!cur || k < cur.rank) best.set(id, { rank: k, text: r.text });
    }
    const out: ExploreStrings = { badge: {}, groups: {}, sections: {}, points: {}, levels: {}, steps: {}, people: {} };
    for (const [id, v] of best) {
      const [scope, item, field] = id.split('\n') as [string, string, string];
      const put = (m: Record<string, { title?: string; summary?: string }>, k: string) => {
        const e = (m[k] ??= {});
        if (field === 'title') e.title = v.text; else if (field === 'summary') e.summary = v.text;
      };
      if (scope === 'badge') {
        if (field === 'title') out.badge.title = v.text; else if (field === 'summary') out.badge.summary = v.text;
      } else if (scope === 'group') put(out.groups, item);
      else if (scope === 'section') put(out.sections, item);
      else if (scope === 'point' || scope === 'item') put(out.points, item);
      else if (scope === 'level') put(out.levels, item);
      else if (scope === 'step') put(out.steps, item);
      else if (scope === 'person') out.people[item] = v.text;
    }
    return out;
  }
}
