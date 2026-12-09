/**
 * Hindi keyword search (task 0262) through the real sidecar index and
 * `BibleSearchService`: Devanagari words must stay whole in the index, nukta,
 * chandrabindu and ZWJ/ZWNJ variants must meet, and a stemmed query must find
 * inflected forms.
 *
 * Fixture text. John 3:16-17 are a short Hindi rendering used only as sample
 * text; the other verses are SYNTHETIC sentences written to exercise the
 * tokenizer (nukta in both encodings, chandrabindu, ZWJ/ZWNJ, inflection).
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
const EYE = 43003020;
const ZW = 43003021;
const BOYS = 43003022;

interface Fixture { abbr: string; lang: string; verses: Array<[number, string]> }

const ZWJ = '\u200D';
const ZWNJ = '\u200C';

const FIXTURES: Fixture[] = [
  { abbr: 'HIN', lang: 'hi', verses: [
    [J16, 'क्योंकि परमेश्वर ने जगत से ऐसा प्रेम रखा कि उसने अपना एकलौता पुत्र दे दिया, ताकि जो कोई उस पर विश्वास करे, वह नाश न हो, परन्तु अनन्त जीवन पाए।'],
    [J17, 'परमेश्वर ने अपने पुत्र को जगत में इसलिये नहीं भेजा कि जगत पर दण्ड की आज्ञा दे, परन्तु इसलिये कि जगत उसके द्वारा उद्धार पाए॥'],
    // combining nukta (ज + ़), precomposed nukta letters (U+0958 क़, U+095E फ़)
    [SYNTH1, 'ज\u093Cिंदगी में प्रेम की बातें होती हैं।'],
    [SYNTH2, '\u0958ुरबानी और \u095Eसल, बहुत।'],
    [43003020, 'उसकी आँख में आंसू थे।'],
    [43003021, `क्\u200Cषमा और क्${'\u200D'}ष की बात।`],
    [43003022, 'लड़का आया, लड़के गए, और लड़कों ने गाया।'],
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


describe('Hindi tokenizer keeps Devanagari words whole', () => {
  it('uses the mark-preserving tokenizer for hi only', () => {
    expect(tokenizerForLanguage('hi')).toContain("categories ''L* N* Co Mn Mc''");
    expect(tokenizerForLanguage('hin')).toBe(tokenizerForLanguage('hi'));
    expect(tokenizerForLanguage('es')).not.toContain('categories');
    expect(getStemmer('hi')).toBeDefined();
  });

  it('finds whole words with vowel signs, conjuncts and a danda attached', async () => {
    expect(ids(await search('परमेश्वर', ['HIN']))).toEqual([J16, J17]);
    expect(ids(await search('उद्धार', ['HIN']))).toEqual([J17]);
    // पाए। and पाए॥ end with a danda
    expect(ids(await search('पाए', ['HIN']))).toEqual([J16, J17]);
    expect(ids(await search('जगत प्रेम', ['HIN']))).toEqual([J16]);
  });

  it('does not match a fragment cut at a vowel sign', async () => {
    // "वर" is the tail of परमेश्वर (श्वर): a split tokenizer would have found it.
    expect(ids(await search('वर', ['HIN']))).toEqual([]);
    expect(ids(await search('"वर"', ['HIN']))).toEqual([]);
  });

  it('searches a phrase', async () => {
    expect(ids(await search('"परमेश्वर ने जगत"', ['HIN']))).toEqual([J16]);
  });
});

describe('Hindi folding: nukta, chandrabindu, ZWJ/ZWNJ', () => {
  it('nukta forms match the base letter and each other, both ways', async () => {
    expect(ids(await search('ज\u093Cिंदगी', ['HIN']))).toEqual([SYNTH1]); // combining nukta
    expect(ids(await search('जिंदगी', ['HIN']))).toEqual([SYNTH1]); // base letter
    expect(ids(await search('\u0958ुरबानी', ['HIN']))).toEqual([SYNTH2]); // precomposed क़
    expect(ids(await search('क\u093Cुरबानी', ['HIN']))).toEqual([SYNTH2]);
    expect(ids(await search('कुरबानी', ['HIN']))).toEqual([SYNTH2]);
    expect(ids(await search('फसल', ['HIN']))).toEqual([SYNTH2]); // text has precomposed फ़
    expect(ids(await search('फ\u093Cसल', ['HIN']))).toEqual([SYNTH2]);
  });

  it('chandrabindu folds to anusvara', async () => {
    expect(ids(await search('आँख', ['HIN']))).toEqual([EYE]);
    expect(ids(await search('आंख', ['HIN']))).toEqual([EYE]);
    expect(ids(await search('आँसू', ['HIN']))).toEqual([EYE]); // text has आंसू
  });

  it('ZWJ and ZWNJ in the text or the query do not matter', async () => {
    expect(ids(await search('क्षमा', ['HIN']))).toEqual([ZW]);
    expect(ids(await search(`क्${ZWNJ}षमा`, ['HIN']))).toEqual([ZW]);
    expect(ids(await search(`क्${ZWJ}षमा`, ['HIN']))).toEqual([ZW]);
    expect(ids(await search('क्ष', ['HIN']))).toEqual([ZW]);
  });

  it('highlights the whole written word, including a nukta or a ZWNJ', async () => {
    const [a] = await search('जिंदगी', ['HIN']);
    expect(marked(a.text)).toEqual(['ज\u093Cिंदगी']);
    const [b] = await search('क्षमा', ['HIN']);
    expect(marked(b.text)).toEqual([`क्${ZWNJ}षमा`]);
    const [c] = await search('फसल', ['HIN']);
    expect(marked(c.text)).toEqual(['\u095Eसल']);
  });
});

describe('Hindi query-time stemming', () => {
  it('a stemmed query finds inflected forms', async () => {
    expect(ids(await search('लड़कों', ['HIN']))).toEqual([BOYS]);
    expect(ids(await search('लड़का', ['HIN']))).toEqual([BOYS]);
    const [r] = await search('लड़के', ['HIN']);
    expect(marked(r.text)).toEqual(['लड़का', 'लड़के', 'लड़कों']);
  });

  it('proximity search folds and stems like the index', async () => {
    const r = await search('जगत परमेश्वर', ['HIN'], { proximityDistance: 4 });
    expect(covered(r)).toEqual(expect.arrayContaining([J16, J17]));
    const r2 = await search('ज\u093Cिंदगी प्रेम', ['HIN'], { proximityDistance: 3 });
    expect(covered(r2)).toContain(SYNTH1);
  });
});

describe('Hindi query compiler and typed references', () => {
  it('stems and folds Hindi words into prefixes', () => {
    expect(compileKeywordQuery({ kind: 'terms', terms: ['लड़कों'], all: true }, 'hi')).toBe('लडक*');
    expect(compileKeywordQuery({ kind: 'terms', terms: ['जगत', 'प्रेम'], all: true }, 'hi')).toBe('जगत* AND "प्रेम"*');
    expect(compileKeywordQuery({ kind: 'terms', terms: ['आँख'], all: true }, 'hi')).toBe('"आंख"*');
  });

  it('SearchQueryParser.isReference accepts Hindi book names and Devanagari digits', async () => {
    const { SearchQueryParser } = await import('./SearchQueryParser');
    const { loadReferenceLocales } = await import('../Reference');
    await loadReferenceLocales(['hi']);
    const parser = new SearchQueryParser();
    expect(parser.isReference('यूहन्ना 3:16', 'hi')).toBe(true);
    expect(parser.isReference('यूहन्ना ३:१६', 'hi')).toBe(true);
    expect(parser.isReference('यूह. ३:१६', 'hi')).toBe(true);
    expect(parser.isReference('परमेश्वर जगत', 'hi')).toBe(false);
  });
});
