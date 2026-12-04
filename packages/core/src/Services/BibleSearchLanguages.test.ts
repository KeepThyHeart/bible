/**
 * Keyword search per module language (task 0244, Part C): Spanish,
 * Portuguese, Russian and Simplified Chinese modules searched through the real
 * sidecar index and `BibleSearchService`.
 *
 * Fixture text. John 3:16-17 in each language are the vetted public-domain
 * samples recorded in `apps/desktop/locales/<tag>/meta.json` and the strings it
 * names (Reina-Valera 1909, old Almeida, Synodal 1876, CUV 1919 "Shen"); the
 * closing words of 3:16 ("vida eterna" / "a vida eterna", "жизнь вечную", "永生") complete the
 * clause the `{link}` placeholder stands for. The other verses are SYNTHETIC
 * sentences written only to exercise the tokenizer (cedilla, tilde, ё, a
 * two-character Chinese word, proximity); they are not claimed Scripture.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BibleSearchService } from './BibleSearchService';
import { BibleRepository } from '../Data/Repositories/BibleRepository';
import { TestSqliteProvider } from '../__tests__/helpers/TestSqliteProvider';
import { openTestSidecarDatabase } from '../__tests__/helpers/TestSidecarDatabase';
import { loadSchemaSql } from '../Data/Schema';
import { SidecarFts5Provider } from '../Data/Access/Fts5/SidecarFts5Provider';
import { configureModuleKeywordIndex, moduleKeywordIndex } from '../Data/Access/Fts5/ModuleKeywordIndex';
import { ensureModuleKeywordIndexes } from '../Data/Repositories/ModuleKeywordIndexes';
import { tokenizerForLanguage } from '../Data/Access/Fts5/sidecarSchema';
import { compileKeywordQuery } from '../Data/Access/Fts5/Fts5QueryCompiler';
import { Fts5Highlighter } from '../Data/Access/Fts5/Fts5Highlighter';
import { getStemmer } from '../Text/stemmers';
import { canonicalLanguage } from '../Text/language';

const SCHEMA = join(__dirname, '..', '..', 'sql', 'schemas', 'initial', 'BibleTranslation.sql');
const J16 = 43003016;
const J17 = 43003017;
const SYNTH1 = 43003018; // synthetic
const SYNTH2 = 43003019; // synthetic

interface Fixture { abbr: string; lang: string; verses: Array<[number, string]> }

const FIXTURES: Fixture[] = [
  { abbr: 'RV09', lang: 'es', verses: [
    [J16, 'Porque de tal manera amó Dios al mundo, que ha dado á su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.'],
    [J17, 'Porque no envió Dios á su Hijo al mundo, para que condene al mundo, mas para que el mundo sea salvo por él.'],
    [SYNTH1, 'Mundo sintético: el amor y la fe llegan lejos.'],
    [SYNTH2, 'El Señor es mi pastor, soy feliz.'],
  ] },
  { abbr: 'ALM', lang: 'pt-BR', verses: [
    [J16, 'Porque assim amou Deus ao mundo, que deu a seu Filho unigênito, para que todo aquele que nele crê não pereça, mas tenha a vida eterna.'],
    [J17, 'Porque Deus enviou o seu Filho ao mundo, não para que condenasse o mundo, mas para que o mundo fosse salvo por ele.'],
    [SYNTH1, 'Frase sintética: a ação do coração é pura.'],
  ] },
  { abbr: 'SYN', lang: 'ru', verses: [
    [J16, 'Ибо так возлюбил Бог мир, что отдал Сына Своего Единородного, дабы всякий верующий в Него, не погиб, но имел жизнь вечную.'],
    [J17, 'Ибо не послал Бог Сына Своего в мир, чтобы судить мир, но чтобы мир спасён был чрез Него.'],
    [SYNTH1, 'Синтетическая фраза: Ёлка стоит у дома.'],
  ] },
  { abbr: 'CUV', lang: 'zh-Hans', verses: [
    [J16, '神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。'],
    [J17, '因为神差他的儿子降世，不是要定世人的罪，乃是要叫世人因他得救。'],
    [SYNTH1, '合成句子：天地之间有爱。'],
    [SYNTH2, '合成句子：爱在天，神在地。'],
  ] },
  { abbr: 'KJV', lang: 'en', verses: [
    [J16, 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'],
    [J17, 'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.'],
  ] },
];

const configuredBefore = moduleKeywordIndex();
let dir: string;
const opened: TestSqliteProvider[] = [];
const repos = new Map<string, BibleRepository>();
let service: BibleSearchService;

const bookRepoStub = {
  getByBookNumber: () => ({ bookName: 'John' }),
  getChapterInfoByBookNumber: () => [],
} as never;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'search-languages-'));
  const indexDir = join(dir, 'kwi');
  mkdirSync(indexDir);
  const provider = new SidecarFts5Provider({ indexDir, openDatabase: openTestSidecarDatabase });
  configureModuleKeywordIndex(provider);

  const paths: string[] = [];
  for (const f of FIXTURES) {
    const path = join(dir, `${f.abbr}.db`);
    const sql = new TestSqliteProvider(path);
    sql.exec(loadSchemaSql(SCHEMA));
    sql.execute(
      `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, format_version,
                                language_code, content_sha256)
       VALUES (1, ?, 'bible', ?, ?, 'bible-module', '0.2', ?, ?)`,
      [`uuid-${f.abbr}`, f.abbr, f.abbr, f.lang, `${f.abbr.toLowerCase().padEnd(8, '0')}${'ab12cd34'.repeat(7)}`]
    );
    for (const [id, text] of f.verses) {
      sql.execute('INSERT INTO bible_verse (verse_id, text, word_count) VALUES (?, ?, ?)', [id, text, text.split(/\s+/).length]);
    }
    sql.close();
    paths.push(path);
  }
  const result = await ensureModuleKeywordIndexes({
    provider,
    modulePaths: paths,
    openModule: (p) => new TestSqliteProvider(p, { readonly: true }),
  });
  expect(result.failed).toEqual([]);

  const modules = new Map<string, BibleRepository>();
  for (const f of FIXTURES) {
    const sql = new TestSqliteProvider(join(dir, `${f.abbr}.db`));
    opened.push(sql);
    const repo = new BibleRepository(sql);
    repos.set(f.abbr, repo);
    modules.set(f.abbr, repo);
  }
  service = new BibleSearchService(modules, bookRepoStub);
});

afterAll(() => {
  configureModuleKeywordIndex(configuredBefore);
  while (opened.length > 0) opened.pop()!.close();
  rmSync(dir, { recursive: true, force: true });
});

const search = (q: string, modules: string[], extra: object = {}) =>
  service.search(q, { modules, autoFuzzy: false, ...extra } as never);
const ids = (r: Array<{ verseId: number }>) => r.map(x => x.verseId);
/** Verse ids a result list covers (a proximity result can span several verses). */
const covered = (r: Array<{ verseId: number; verseIds?: number[] }>) => r.flatMap(x => x.verseIds ?? [x.verseId]);
const marked = (text: string) => [...text.matchAll(/<strong><u>(.*?)<\/u><\/strong>/g)].map(m => m[1]);

describe('per-language tokenizer choice (C1)', () => {
  it('keeps Porter for English and uses non-Porter unicode61 elsewhere', () => {
    expect(tokenizerForLanguage('en')).toBe('porter unicode61');
    expect(tokenizerForLanguage('en-US')).toBe('porter unicode61');
    expect(tokenizerForLanguage(undefined)).toBe('porter unicode61');
    for (const l of ['es', 'pt', 'pt-BR', 'ru', 'zh-Hans', 'ja', 'fr']) {
      expect(tokenizerForLanguage(l)).toBe('unicode61 remove_diacritics 2');
    }
  });

  it('records the choice in kwi_meta and rebuilds nothing that is current', async () => {
    const provider = moduleKeywordIndex() as SidecarFts5Provider;
    const info = repos.get('RV09')!.getModuleInfo()!;
    const status = await provider.status({
      moduleUuid: info.moduleUuid!, moduleType: 'bible', contentSha256: info.contentSha256!, languageCode: 'es',
    });
    expect(status.state).toBe('ready');
    // The same index asked for under another language's tokenizer is stale.
    const asEnglish = await provider.status({
      moduleUuid: info.moduleUuid!, moduleType: 'bible', contentSha256: info.contentSha256!, languageCode: 'en',
    });
    expect(asEnglish.state).toBe('stale');
  });

  it('resolves language tags: zh-Hans and pt-BR use their primary subtag', () => {
    expect(canonicalLanguage('zh-Hans')).toBe('zh');
    expect(canonicalLanguage('pt-BR')).toBe('pt');
    expect(canonicalLanguage('rus')).toBe('ru');
    expect(getStemmer('pt-BR')).toBeDefined();
    expect(getStemmer('ru')).toBeDefined();
    expect(getStemmer('zh-Hans')).toBeUndefined();
  });
});

describe('multi-word, phrase and highlighting', () => {
  it('finds several words in Spanish, Portuguese and Russian', async () => {
    expect(ids(await search('Dios mundo', ['RV09']))).toEqual([J16, J17]);
    expect(ids(await search('Deus mundo', ['ALM']))).toEqual([J16, J17]);
    expect(ids(await search('Бог мир', ['SYN']))).toEqual([J16, J17]);
  });

  it('searches a phrase', async () => {
    expect(ids(await search('"ha dado á su Hijo"', ['RV09']))).toEqual([J16]);
    expect(ids(await search('"Сына Своего"', ['SYN']))).toEqual([J16, J17]);
    expect(ids(await search('"Сына Своего Единородного"', ['SYN']))).toEqual([J16]);
  });

  it('highlights the word that matched, including stemmed forms', async () => {
    const [es] = await search('creer', ['RV09']);
    expect(es.verseId).toBe(J16);
    expect(marked(es.text)).toEqual(['cree']);
    const [ru] = await search('возлюбить', ['SYN']);
    expect(marked(ru.text)).toEqual(['возлюбил']);
    expect(ru.matches.map(m => m.term)).toEqual(['возлюбил']);
  });
});

describe('folding (C3)', () => {
  it('Spanish: á matches a, and ó matches o, both ways', async () => {
    expect(ids(await search('"dado a su"', ['RV09']))).toEqual([J16]);
    expect(ids(await search('"dado á su"', ['RV09']))).toEqual([J16]);
    expect(ids(await search('amo', ['RV09']))).toContain(J16);
    expect(ids(await search('amó', ['RV09']))).toContain(J16);
  });

  it('Portuguese: ç, ã and ê fold', async () => {
    expect(ids(await search('acao coracao', ['ALM']))).toEqual([SYNTH1]);
    expect(ids(await search('ação coração', ['ALM']))).toEqual([SYNTH1]);
    expect(ids(await search('unigenito', ['ALM']))).toEqual([J16]);
    expect(ids(await search('nao', ['ALM']))).toEqual([J16, J17]);
  });

  it('Russian: ё matches е in either direction', async () => {
    expect(ids(await search('спасен', ['SYN']))).toEqual([J17]);
    expect(ids(await search('спасён', ['SYN']))).toEqual([J17]);
    expect(ids(await search('елка', ['SYN']))).toEqual([SYNTH1]);
    expect(ids(await search('ёлка', ['SYN']))).toEqual([SYNTH1]);
    const [r] = await search('спасен', ['SYN']);
    expect(marked(r.text)).toEqual(['спасён']);
  });
});

describe('query-time stemming (C2)', () => {
  it('Spanish: condenar finds condene', async () => {
    expect(ids(await search('condenar', ['RV09']))).toEqual([J17]);
  });
  it('Portuguese: condenar finds condenasse', async () => {
    expect(ids(await search('condenar', ['ALM']))).toEqual([J17]);
  });
  it('Russian: case endings fold together', async () => {
    expect(ids(await search('Богу', ['SYN']))).toEqual([J16, J17]);
    expect(ids(await search('верующего', ['SYN']))).toEqual([J16]);
    expect(ids(await search('Сын', ['SYN']))).toEqual([J16, J17]);
  });
  it('the Russian stemmer is conservative', () => {
    const ru = getStemmer('ru')!;
    expect(ru('бога')).toBe('бог');
    expect(ru('мир')).toBe('мир');
    expect(ru('он')).toBe('он');
    expect(ru('верующий')).toBe('верующ');
    expect(ru('возлюбил')).toBe('возлюб');
  });
});

describe('Chinese (C1)', () => {
  it('finds a two-character word and marks exactly it', async () => {
    const r = await search('世人', ['CUV']);
    expect(ids(r)).toEqual([J16, J17]);
    expect(r[0].matches).toEqual([{ term: '世人', startPos: 2, endPos: 4 }]);
    expect(marked(r[0].text)).toEqual(['世人']);
    expect(r[0].text.startsWith('神爱<strong><u>世人</u></strong>，')).toBe(true);
  });

  it('marks a word at the end of the verse (永生)', async () => {
    const r = await search('永生', ['CUV']);
    expect(ids(r)).toEqual([J16]);
    expect(marked(r[0].text)).toEqual(['永生']);
    const start = FIXTURES[3].verses[0][1].indexOf('永生');
    expect(r[0].matches).toEqual([{ term: '永生', startPos: start, endPos: start + 2 }]);
  });

  it('finds a single character and a four-character run', async () => {
    expect(ids(await search('神', ['CUV'])).sort()).toEqual([J16, J17, SYNTH2].sort());
    expect(ids(await search('神爱世人', ['CUV']))).toEqual([J16]);
  });

  it('does not match across a punctuation gap or out of order', async () => {
    expect(ids(await search('人世', ['CUV']))).toEqual([]);
    expect(ids(await search('永生神', ['CUV']))).toEqual([]);
    expect(ids(await search('"神爱世人，甚至"', ['CUV']))).toEqual([J16]);
  });

  it('several Chinese words are ANDed', async () => {
    expect(ids(await search('神爱 永生', ['CUV']))).toEqual([J16]);
  });

  it('compiles a CJK query to a phrase of single characters', () => {
    expect(compileKeywordQuery({ kind: 'terms', terms: ['神爱世人'], all: true }, 'zh-Hans')).toBe('"神 爱 世 人"');
    expect(compileKeywordQuery({ kind: 'phrase', phrase: '神爱世人' }, 'zh')).toBe('"神 爱 世 人"');
    expect(compileKeywordQuery({ kind: 'terms', terms: ['神爱世人'], all: true })).toBe('神爱世人');
  });

  it('word proximity works between Chinese words', async () => {
        const r = await search('爱 神', ['CUV'], { proximityDistance: 3 });
    expect(covered(r)).toContain(SYNTH2);
  });
});

describe('review fixes: proximity, highlighting, short stems, index rebuild', () => {
  it('Chinese proximity between two two-character words', async () => {
    const r = await search('合成 天地', ['CUV'], { proximityDistance: 5 });
    expect(covered(r)).toContain(SYNTH1);
    // 合成 is in SYNTH2 as well, but 天地 is not: only SYNTH1 holds both.
    expect(covered(r)).not.toContain(J16);
    const none = await search('合成 永生', ['CUV'], { proximityDistance: 1 });
    expect(covered(none)).toEqual([]);
  });

  it('proximity highlighting folds: senor marks Señor, елка marks Ёлка', async () => {
    const es = await search('senor pastor', ['RV09'], { proximityDistance: 3 });
    const hit = es.find(x => (x.verseIds ?? [x.verseId]).includes(SYNTH2))!;
    expect(marked(hit.text)).toEqual(expect.arrayContaining(['Señor', 'pastor']));
    expect(hit.matches.length).toBeGreaterThan(0);
    const ru = await search('елка стоит', ['SYN'], { proximityDistance: 3 });
    expect(marked(ru[0].text)).toEqual(expect.arrayContaining(['Ёлка']));
  });

  it('a two-letter word is not stem-prefixed: fe does not match feliz', async () => {
    expect(ids(await search('fe', ['RV09']))).toEqual([SYNTH1]);
    expect(compileKeywordQuery({ kind: 'terms', terms: ['fe'], all: true }, 'es')).toBe('fe');
    expect(compileKeywordQuery({ kind: 'terms', terms: ['condenar'], all: true }, 'es')).toBe('conden*');
    expect(compileKeywordQuery({ kind: 'terms', terms: ['amor'], all: true }, 'es')).toBe('amor*');
  });

  it('the highlighter keeps ё in its output', () => {
    const hl = new Fts5Highlighter(repos.get('SYN')!.getSql(), undefined, 'ru');
    const m = compileKeywordQuery({ kind: 'terms', terms: ['елка'], all: true }, 'ru');
    expect(hl.highlightMatch('Ёлка стоит', m, '[', ']')).toBe('[Ёлка] стоит');
  });

  it('language lookups are cached per module', async () => {
    await search('Dios', ['RV09']);
    const repo = repos.get('RV09')!;
    const spy = vi.spyOn(repo, 'getModuleInfo');
    await search('Dios', ['RV09']);
    const warm = spy.mock.calls.length;
    spy.mockClear();
    await search('mundo', ['RV09']);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(warm);
    expect(warm).toBeLessThanOrEqual(3);
    spy.mockRestore();
  });

  it('an old Porter book index on a Spanish module is dropped and rebuilt', () => {
    const sql = new TestSqliteProvider(join(dir, 'stale.db'));
    opened.push(sql);
    sql.exec(loadSchemaSql(SCHEMA));
    sql.execute(
      `INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, format_version,
                                language_code, content_sha256)
       VALUES (1, 'uuid-stale', 'bible', 'STL', 'STL', 'bible-module', '0.2', 'es', ?)`,
      ['5'.repeat(64)]
    );
    sql.execute(`CREATE VIRTUAL TABLE book_search_index USING fts5(book_number UNINDEXED, text, tokenize='porter unicode61')`);
    sql.execute(`CREATE TABLE book_search_metadata (metadata_id INTEGER PRIMARY KEY AUTOINCREMENT, book_number INTEGER NOT NULL UNIQUE,
      is_indexed INTEGER DEFAULT 0, last_indexed TEXT, verse_count INTEGER, char_count INTEGER, metadata TEXT)`);
    sql.execute(`INSERT INTO book_search_metadata (book_number, is_indexed) VALUES (43, 1)`);
    const repo = new BibleRepository(sql);
    expect(repo.ensureSearchTablesExist()).toBe(true);
    const ddl = sql.queryOne<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'book_search_index'")!.sql;
    expect(ddl).toContain('unicode61 remove_diacritics 2');
    expect(ddl).not.toContain('porter');
    expect(repo.isBookIndexed(43)).toBe(false);
  });
});

describe('proximity (book index) in other languages', () => {
  it('Russian words within a few words of each other', async () => {
    const r = await search('Бог мир', ['SYN'], { proximityDistance: 5 });
    expect(covered(r)).toEqual(expect.arrayContaining([J16, J17]));
  });
  it('Spanish folded and stemmed terms', async () => {
    const r = await search('Dios mundo', ['RV09'], { proximityDistance: 4 });
    expect(covered(r)).toEqual(expect.arrayContaining([J16]));
  });
});

describe('mixed-language module sets do not cross-contaminate', () => {
  const all = FIXTURES.map(f => f.abbr);

  it('each module answers in its own language', async () => {
    const r = await search('世人', all);
    expect(new Set(r.map(x => x.module))).toEqual(new Set(['CUV']));
    const es = await search('Dios', all);
    expect(new Set(es.map(x => x.module))).toEqual(new Set(['RV09']));
    const ru = await search('Бог', all);
    expect(new Set(ru.map(x => x.module))).toEqual(new Set(['SYN']));
  });

  it('English keeps Porter stemming, others do not get it', async () => {
    const r = await service.search('loves', { modules: all, autoFuzzy: false } as never);
    expect(r.map(x => x.module)).toEqual(['KJV']);
    // "loves" is not a stem-prefix of Spanish "amor": no English leakage.
    expect((await search('loved', ['RV09', 'ALM', 'SYN', 'CUV'])).length).toBe(0);
  });

  it('Latin-script modules in different languages stay separate', async () => {
    // "mundo" exists in both es and pt; "Mundo" with ç-less folding finds both,
    // but "sintética" (pt) must not be found through the Spanish module's stem rules.
    const both = await service.search('mundo', { modules: ['RV09', 'ALM'], autoFuzzy: false, maxResults: 50 } as never);
    expect(both.length).toBeGreaterThan(0);
    const pt = await search('sintética', ['RV09', 'ALM']);
    expect(pt.map(x => x.module)).toEqual(['ALM']);
  });
});

describe('English-only pieces (C4)', () => {
  it('does not retry character variants or auto-fuzzy for non-English modules', async () => {
    // "aenon" would be rewritten to "ænon" for an English module; here it must simply find nothing.
    expect(await service.search('aenon', { modules: ['SYN'] } as never)).toEqual([]);
    // Auto-fuzzy would add wildcard matches; for a Spanish module it must not run.
    const withFuzzy = await service.search('Dios', { modules: ['RV09'] } as never);
    const without = await search('Dios', ['RV09']);
    expect(ids(withFuzzy)).toEqual(ids(without));
  });

  it('KJV spelling suggestions stay available for English', async () => {
    expect(await service.getSuggestions('neighbor')).toEqual(['neighbour']);
  });

  it('highlighter for a Spanish module marks a stop-word-like term', async () => {
    const hl = new Fts5Highlighter(repos.get('RV09')!.getSql(), undefined, 'es');
    const spans = hl.spans('dado á su Hijo', { kind: 'terms', terms: ['a'], all: true });
    expect(spans.map(s => s.term)).toEqual(['á']);
  });
});

describe('query compiler per language and reference detection', () => {
  it('stems es/pt/ru words to prefixes and leaves English alone', () => {
    expect(compileKeywordQuery({ kind: 'terms', terms: ['condenar', 'mundo'], all: true }, 'es')).toBe('conden* AND mundo*');
    expect(compileKeywordQuery({ kind: 'terms', terms: ['спасён'], all: true }, 'ru')).toBe('спасен*');
    expect(compileKeywordQuery({ kind: 'near', terms: ['Бог', 'мир'], distance: 5 }, 'ru')).toBe('NEAR(бог* мир*, 5)');
    expect(compileKeywordQuery({ kind: 'terms', terms: ['loved'], all: true }, 'en')).toBe('loved');
  });

  it('SearchQueryParser.isReference accepts Cyrillic and CJK references, with or without a locale', async () => {
    const { SearchQueryParser } = await import('./SearchQueryParser');
    const { loadReferenceLocales } = await import('../Reference');
    await loadReferenceLocales(['ru']);
    const parser = new SearchQueryParser();
    expect(parser.isReference('Ин 3:16')).toBe(true);
    expect(parser.isReference('Ин 3:16', 'ru')).toBe(true);
    expect(parser.isReference('约翰福音3:16', 'zh-Hans')).toBe(true);
    expect(parser.isReference('Бог мир')).toBe(false);
  });
});
