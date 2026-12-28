import type { ISql } from '../Core/ISql';
import type { ExploreArt, ExploreBadge, ExploreEmblem, ExploreQuote, ExploreStrings, SectionContent } from '../../Explore/content';
import type { AfterDef, BadgeDef, GroupDef, LevelNo, PointDef, SectionDef, VerseRange } from '../../Explore/types';
import type { ExploreModuleInfo, IExploreRepository } from './IExploreRepository';

interface BadgeRow {
  badge_key: string; version: number; sort_order: number; books: string; difficulty: string | null; art_key: string;
  review_questions: number; review_pass: number;
}

function parseJson(raw: string | null): unknown {
  if (raw === null || raw === '') return undefined;
  try { return JSON.parse(raw) as unknown; } catch { return undefined; }
}

function parseOptions(raw: string | null): Record<string, unknown> | undefined {
  const v = parseJson(raw);
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** `lang`, then its base language ('pt-BR' -> 'pt'). Lower-cased compare; never another language. */
export function languageChain(lang: string): string[] {
  const l = lang.trim();
  const base = l.split(/[-_]/)[0] ?? l;
  return base.toLowerCase() === l.toLowerCase() ? [l] : [l, base];
}

/** The `explore_*` tables mapped onto the rules' own types. Read-only. */
export class ExploreRepository implements IExploreRepository {
  constructor(private readonly sql: ISql) {}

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
    const quotes = this.sql.queryAll<{ section_key: string; quote_key: string; verse_id: number; speaker_key: string }>(
      'SELECT section_key, quote_key, verse_id, speaker_key FROM explore_quote WHERE badge_key = ? ORDER BY section_key, quote_key', [badgeKey]);
    const texts = this.sql.queryAll<{ section_key: string; quote_key: string; bible_uuid: string; text: string }>(
      'SELECT section_key, quote_key, bible_uuid, text FROM explore_quote_text WHERE badge_key = ?', [badgeKey]);
    return quotes.map((q) => ({
      key: q.quote_key, section: q.section_key, verseId: q.verse_id, speaker: q.speaker_key,
      texts: Object.fromEntries(texts.filter((t) => t.section_key === q.section_key && t.quote_key === q.quote_key).map((t) => [t.bible_uuid, t.text])),
    }));
  }

  getSection(_badgeKey: string, _sectionKey: string, _lang: string): SectionContent | null {
    return null; // WP 1
  }

  hasSteps(): boolean {
    return false; // WP 1
  }

  private build(r: BadgeRow, lang: string): ExploreBadge {
    const key = r.badge_key;
    const q = <T>(sql: string) => this.sql.queryAll<T>(sql, [key]);
    const groupRows = q<{ group_key: string; sort_order: number }>('SELECT group_key, sort_order FROM explore_group WHERE badge_key = ? ORDER BY sort_order, group_key');
    const levelRows = q<{ level: number; electives: number; review_questions: number | null; review_pass: number | null; emblem_art_key: string | null; emblem_x: number | null; emblem_y: number | null }>(
      'SELECT level, electives, review_questions, review_pass, emblem_art_key, emblem_x, emblem_y FROM explore_level WHERE badge_key = ? ORDER BY level');
    const levelGroups = q<{ level: number; group_key: string; minimum: number }>('SELECT level, group_key, minimum FROM explore_level_group WHERE badge_key = ?');
    const sectionRows = q<{ section_key: string; group_key: string; sort_order: number; required: number; review_questions: number | null; review_pass: number | null }>(
      'SELECT section_key, group_key, sort_order, required, review_questions, review_pass FROM explore_section WHERE badge_key = ? ORDER BY sort_order, section_key');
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
      return {
        key: s.section_key, required: s.required === 1, group: s.group_key, sortOrder: s.sort_order,
        ranges: ranges('passage'), keyVerses: ranges('key'),
        ...(reading.length ? { reading } : {}), ...(noBlank.length ? { noBlank } : {}),
        points, after,
        activities: activityRows.filter((a) => a.section_key === s.section_key).map((a) => {
          const options = parseOptions(a.options);
          return { key: a.activity_key, kind: a.kind, sortOrder: a.sort_order, ...(options ? { options } : {}) };
        }),
        ...(s.review_questions !== null ? { review: { questions: s.review_questions, correct: s.review_pass ?? 0 } } : {}),
      };
    });
    const def: BadgeDef = {
      key, version: r.version, questions: r.review_questions, pass: r.review_pass, groups, sections,
      levels: levelRows.map((l) => ({
        level: l.level as LevelNo, electives: l.electives,
        ...(l.review_questions !== null ? { questions: l.review_questions, pass: l.review_pass ?? undefined } : {}),
      })),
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
    const rows = this.sql.queryAll<{ lang: string; scope: string; item: string; field: string; text: string }>(
      'SELECT lang, scope, item, field, text FROM explore_string WHERE badge_key = ?', [badge]);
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
      else if (scope === 'point') put(out.points, item);
      else if (scope === 'level') put(out.levels, item);
      else if (scope === 'person') out.people[item] = v.text;
    }
    return out;
  }
}
