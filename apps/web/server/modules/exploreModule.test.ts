import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { loadSchemaSql } from '@bible/core';
import { serverModules } from './serverModules';
import { exploreManifest } from './explore/manifest';
import { clearRouteRegistry } from '../routes/routeRegistry';
import { validateBuiltinManifest } from '../core';
import { DatabaseManager } from '../DatabaseManager';
import { SqliteProvider } from '../providers/SqliteProvider';
import { createExploreRoutes, type ExploreRouteOptions } from './explore/routes';

const SCHEMAS = resolve(__dirname, '../../../../packages/core/sql/schemas/initial');

beforeEach(() => {
  clearRouteRegistry();
  vi.resetModules();
});

async function freshLoad(flags: (flag: string) => boolean, overrides: Record<string, boolean> = {}) {
  const loader = await import('./loadServerModules');
  const registry = await import('../routes/routeRegistry');
  registry.clearRouteRegistry();
  const handle = await loader.loadServerModules({ flags: { isEnabled: flags }, overrides: () => overrides });
  return { loader, registry, handle };
}

describe('explore server module', () => {
  it('manifest validates, is flagged and is in the table', () => {
    expect(validateBuiltinManifest(exploreManifest)).toEqual([]);
    expect(exploreManifest.flag).toBe('explore');
    expect(serverModules.map((m) => m.manifest.id)).toContain('explore');
    expect(exploreManifest.contributes.serverRoutes?.map((r) => r.path)).toEqual(['/api/explore']);
  });

  it('enabled: /api/explore registers under moduleId explore', async () => {
    const { registry } = await freshLoad(() => true);
    expect(registry.listRoutes('explore').map((r) => r.path)).toEqual(['/api/explore']);
  });

  it('disabled by flag: the route file is never imported and /api/explore answers 404 JSON', async () => {
    const imported = vi.fn();
    vi.doMock('./explore/routes', () => { imported(); return {}; });
    const { registry, loader } = await freshLoad((f) => f !== 'explore');
    expect(imported).not.toHaveBeenCalled();
    expect(registry.getRegisteredRoutes().filter((r) => r.path === '/api/explore')).toEqual([]);
    expect(loader.listServerModules().find((m) => m.id === 'explore')).toMatchObject({ enabled: false });

    const app = express();
    const unavailable = await import('./unavailableRoutes');
    app.use(unavailable.createUnavailableRoutes());
    app.get('*', (_req, res) => res.status(200).send('spa'));
    const res = await request(app).get('/api/explore/badges').set('Accept', 'application/json');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'FEATURE_UNAVAILABLE', feature: 'explore' });
    vi.doUnmock('./explore/routes');
  });
});

interface ExploreSpec {
  abbr: string;
  uuid: string;
  badgeKey: string;
  /** Title strings by language. */
  titles: Record<string, string>;
  artBytes?: number[];
  /** Give the `creation` section one step and two written questions (English words for the first only). */
  steps?: boolean;
}

/** A data dir holding a real (empty) main.db and any number of installed explore modules. */
function buildDataDir(specs: ExploreSpec[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'explore-routes-'));
  mkdirSync(join(dir, 'modules'));
  const main = new SqliteProvider(join(dir, 'main.db'));
  main.exec(loadSchemaSql(join(SCHEMAS, 'MainDatabase.sql')));

  for (const s of specs) {
    const file = `explore_${s.abbr}.db`;
    const e = new SqliteProvider(join(dir, 'modules', file));
    e.exec(loadSchemaSql(join(SCHEMAS, 'Explore.sql')));
    e.exec(`INSERT INTO module_info (info_id, module_uuid, module_type, abbreviation, full_name, format, license_spdx)
      VALUES (1, '${s.uuid}', 'explore', '${s.abbr}', 'Explore ${s.abbr}', 'explore-module', 'CC-BY-SA-4.0');
      INSERT INTO explore_badge (badge_key, version, sort_order, books, art_key) VALUES ('${s.badgeKey}', 1, 1, '[1]', 'genesis');
      INSERT INTO explore_group (badge_key, group_key, sort_order) VALUES ('${s.badgeKey}', 'beginnings', 1);
      INSERT INTO explore_section (badge_key, section_key, group_key, sort_order, required) VALUES
        ('${s.badgeKey}', 'creation', 'beginnings', 1, 1), ('${s.badgeKey}', 'flood', 'beginnings', 2, 0);
      INSERT INTO explore_range (badge_key, section_key, role, sort_order, verse_start, verse_end) VALUES
        ('${s.badgeKey}', 'creation', 'passage', 1, 1001001, 1002025), ('${s.badgeKey}', 'flood', 'passage', 1, 1006001, 1008022);
      INSERT INTO explore_activity (badge_key, section_key, activity_key, kind, sort_order) VALUES
        ('${s.badgeKey}', 'creation', 'blanks', 'blanks', 1), ('${s.badgeKey}', 'flood', 'blanks', 'blanks', 1);
      INSERT INTO explore_level (badge_key, level, electives) VALUES ('${s.badgeKey}', 1, 0);`);
    if (s.steps) {
      e.exec(`UPDATE explore_section SET list_type = 'events' WHERE section_key = 'creation';
        INSERT INTO explore_step (badge_key, section_key, step_key, stage, sort_order, ranges, recipe) VALUES
          ('${s.badgeKey}', 'creation', 'light', 'know', 1, '[[1001001,1001005]]', NULL),
          ('${s.badgeKey}', 'creation', 'order', 'understand', 2, NULL, 'order'),
          ('${s.badgeKey}', 'creation', 'check', 'check', 3, NULL, NULL);
        INSERT INTO explore_item (badge_key, section_key, item_key, sort_order, verse_start, verse_end, unordered) VALUES
          ('${s.badgeKey}', 'creation', 'e01', 1, 1001001, 1001002, 0), ('${s.badgeKey}', 'creation', 'e02', 2, 1001003, 1001005, 0);
        INSERT INTO explore_string (badge_key, lang, scope, item, field, text) VALUES
          ('${s.badgeKey}', 'en', 'item', 'creation/e01', 'title', 'The earth is made'), ('${s.badgeKey}', 'en', 'item', 'creation/e02', 'title', 'Light is made'),
          ('${s.badgeKey}', 'en', 'person', 'god', 'title', 'God'), ('${s.badgeKey}', 'en', 'person', 'eden', 'title', 'Eden'),
          ('${s.badgeKey}', 'pt', 'person', 'god', 'title', 'Deus');
        INSERT INTO explore_entry (badge_key, entry_key, type, group_key, data, verses) VALUES
          ('${s.badgeKey}', 'god', 'person', 'God', '{"quiet":true}', '[1001001,1001003]'), ('${s.badgeKey}', 'eden', 'place', 'Places', '{}', '[1002008]');
        INSERT INTO explore_entry_form (badge_key, entry_key, bible_uuid, forms) VALUES
          ('${s.badgeKey}', 'god', 'kjv-uuid', '["God"]'), ('${s.badgeKey}', 'god', 'bsb-uuid', '["God","LORD"]'), ('${s.badgeKey}', 'eden', 'kjv-uuid', '["Eden"]');
        INSERT INTO explore_quote (badge_key, section_key, quote_key, verse_id, speaker_key, whole) VALUES
          ('${s.badgeKey}', '', 's1001003', 1001003, 'god', 0), ('${s.badgeKey}', 'creation', 's1001003', 1001003, 'god', 1);
        INSERT INTO explore_quote_text (badge_key, section_key, quote_key, bible_uuid, text) VALUES
          ('${s.badgeKey}', '', 's1001003', 'kjv-uuid', 'Let there be light'), ('${s.badgeKey}', '', 's1001003', 'bsb-uuid', 'Let there be light, he said.');
        INSERT INTO explore_question (badge_key, section_key, question_key, step_key, kind, tier, sort_order, spare, data) VALUES
          ('${s.badgeKey}', 'creation', 'q001', 'light', 'truefalse', 1, 1, 0, '{"verses":[[1001003,1001003]],"answer":true}'),
          ('${s.badgeKey}', 'creation', 'q002', 'light', 'truefalse', 1, 2, 0, '{"verses":[[1001004,1001004]],"answer":false}');
        INSERT INTO explore_question_text (badge_key, section_key, question_key, lang, body) VALUES
          ('${s.badgeKey}', 'creation', 'q001', 'en', '{"say":"The lamp was lit.","why":"It was lit at dusk."}');
        UPDATE explore_badge SET options = '{"slips":{"single":10,"words":3}}' WHERE badge_key = '${s.badgeKey}';
        INSERT INTO explore_blank_bible (badge_key, lang, sort_order, bible_uuid, abbreviation) VALUES ('${s.badgeKey}', 'en', 0, 'kjv-uuid', 'KJV');
        INSERT INTO explore_blank (badge_key, section_key, bible_uuid, verse_id, marks, slips) VALUES
          ('${s.badgeKey}', 'creation', 'kjv-uuid', 1001001, '[[2,"beginning",2],[3,"God",3]]', NULL),
          ('${s.badgeKey}', 'creation', 'kjv-uuid', 1001003, '[[3,"light",2]]', '[2,4]'),
          ('${s.badgeKey}', 'flood', 'kjv-uuid', 1006001, '[[1,"men",2]]', NULL);
        INSERT INTO explore_topic (badge_key, section_key, topic_key, sort_order, verses, also) VALUES
          ('${s.badgeKey}', 'creation', 't01', 1, '[1001002,1001005]', '[1001003]'), ('${s.badgeKey}', 'creation', 't02', 2, '[1001004]', '[]');
        INSERT INTO explore_string (badge_key, lang, scope, item, field, text) VALUES ('${s.badgeKey}', 'en', 'topic', 'creation/t01', 'title', 'God creates light');`);
    }
    for (const [lang, title] of Object.entries(s.titles)) {
      e.execute(`INSERT INTO explore_string (badge_key, lang, scope, item, field, text) VALUES (?, ?, 'badge', '', 'title', ?)`, [s.badgeKey, lang, title]);
    }
    if (s.artBytes) {
      e.execute(`INSERT INTO explore_art (art_key, size, mime, data) VALUES ('genesis', 720, 'image/png', ?)`, [Buffer.from(s.artBytes)]);
    }
    e.close();
    main.execute(
      `INSERT INTO module_metadata (module_uuid, module_type, module_name, abbreviation, database_path) VALUES (?, 'explore', ?, ?, ?)`,
      [s.uuid, `Explore ${s.abbr}`, s.abbr, `modules/${file}`],
    );
  }
  main.close();
  return dir;
}

const A: ExploreSpec = {
  abbr: 'EA', uuid: '00000000-0000-4000-8000-0000000000e1', badgeKey: 'test.genesis',
  titles: { en: 'Genesis', 'pt-BR': 'Gênesis (BR)', pt: 'Gênesis', fr: 'Genèse' },
  artBytes: [1, 2, 3, 4, 5],
};
const STEPPED: ExploreSpec = { ...A, abbr: 'ES', uuid: '00000000-0000-4000-8000-0000000000e3', steps: true };
const B: ExploreSpec = {
  abbr: 'EB', uuid: '00000000-0000-4000-8000-0000000000e2', badgeKey: 'test.genesis',
  titles: { en: 'Genesis (second module)' },
};

describe('Explore routes', () => {
  const dirs: string[] = [];
  const managers: DatabaseManager[] = [];

  function appFor(specs: ExploreSpec[], options: ExploreRouteOptions = {}): express.Express {
    const dir = buildDataDir(specs);
    dirs.push(dir);
    const db = new DatabaseManager(dir, dir);
    managers.push(db);
    const app = express();
    app.use('/api/explore', createExploreRoutes(db, options));
    return app;
  }

  afterAll(() => {
    for (const m of managers) m.closeAll();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it('lists badges in the default language with cache headers and an ETag', async () => {
    const app = appFor([A]);
    const res = await request(app).get('/api/explore/badges');
    expect(res.status).toBe(200);
    expect(res.body.badges).toHaveLength(1);
    const b = res.body.badges[0];
    expect(b.def.key).toBe('test.genesis');
    expect(b.def.sections.map((s: { key: string }) => s.key)).toEqual(['creation', 'flood']);
    expect(b.strings.badge.title).toBe('Genesis');
    expect(res.headers['cache-control']).toBe('private, max-age=3600, stale-while-revalidate=86400');
    const again = await request(app).get('/api/explore/badges').set('If-None-Match', res.headers.etag);
    expect(again.status).toBe(304);
  });

  it('resolves strings: the language, then its base language, never another; bad lang falls back to en', async () => {
    const app = appFor([A]);
    const title = async (q: string) => (await request(app).get(`/api/explore/badges${q}`)).body.badges[0].strings.badge.title;
    expect(await title('?lang=pt-BR')).toBe('Gênesis (BR)');
    expect(await title('?lang=pt-PT')).toBe('Gênesis');
    expect(await title('?lang=fr')).toBe('Genèse');
    expect(await title('?lang=de')).toBeUndefined();
    expect(await title('?lang=%3Cbad%3E')).toBe('Genesis');
  });

  it('returns one badge, or 404', async () => {
    const app = appFor([A]);
    const ok = await request(app).get('/api/explore/badges/test.genesis?lang=pt');
    expect(ok.status).toBe(200);
    expect(ok.body.badge.strings.badge.title).toBe('Gênesis');
    const missing = await request(app).get('/api/explore/badges/nope');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
    expect((await request(app).get('/api/explore/badges/bad%20key')).status).toBe(400);
  });

  it('with no module installed: 200 and an empty list; a badge and art are 404', async () => {
    const app = appFor([]);
    const res = await request(app).get('/api/explore/badges');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ badges: [] });
    expect((await request(app).get('/api/explore/badges/test.genesis')).status).toBe(404);
    expect((await request(app).get('/api/explore/art/genesis/720')).status).toBe(404);
  });

  it('merges two modules; the first wins a duplicate badge_key', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const app = appFor([A, B]);
    const res = await request(app).get('/api/explore/badges');
    expect(res.body.badges).toHaveLength(1);
    expect(res.body.badges[0].moduleUuid).toBe(A.uuid);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('serves art bytes with the stored mime, a strong ETag, and 304 on a match', async () => {
    const app = appFor([A]);
    const res = await request(app).get('/api/explore/art/genesis/720').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect([...(res.body as Buffer)]).toEqual([1, 2, 3, 4, 5]);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers.etag).toMatch(/^"[0-9a-f]{32}"$/);
    const cached = await request(app).get('/api/explore/art/genesis/720').set('If-None-Match', res.headers.etag);
    expect(cached.status).toBe(304);
    const other = await request(app).get('/api/explore/art/genesis/720').set('If-None-Match', '"different"');
    expect(other.status).toBe(200);
  });

  it('art: 404 when missing, 400 for an invalid key or size', async () => {
    const app = appFor([A]);
    expect((await request(app).get('/api/explore/art/genesis/160')).status).toBe(404);
    expect((await request(app).get('/api/explore/art/missing/720')).status).toBe(404);
    expect((await request(app).get('/api/explore/art/genesis/abc')).status).toBe(400);
    expect((await request(app).get('/api/explore/art/genesis/0')).status).toBe(400);
    expect((await request(app).get('/api/explore/art/genesis/-5')).status).toBe(400);
    expect((await request(app).get('/api/explore/art/bad%20key/720')).status).toBe(400);
    expect((await request(app).get(`/api/explore/art/${'a'.repeat(65)}/720`)).status).toBe(400);
  });
  describe('one section', () => {
    const url = '/api/explore/badges/test.genesis/sections/creation';

    it('gives its steps and written questions with words in the language, cached like the catalogue', async () => {
      const app = appFor([STEPPED]);
      const res = await request(app).get(`${url}?lang=en&v=1`);
      expect(res.status).toBe(200);
      const sec = res.body.section;
      expect(sec).toMatchObject({ badge: 'test.genesis', section: 'creation', revision: 1 });
      expect(sec.quotes).toEqual([{ key: 's1001003', section: 'creation', verseId: 1001003, speaker: 'god', texts: {}, whole: true }]);
      expect(sec.steps).toEqual([{ key: 'light', stage: 'know' }, { key: 'order', stage: 'understand', recipe: 'order' }, { key: 'check', stage: 'check' }]);
      expect(sec.list).toEqual({ type: 'events', items: [
        { key: 'e01', sortOrder: 1, verseStart: 1001001, verseEnd: 1001002, unordered: false, text: 'The earth is made' },
        { key: 'e02', sortOrder: 2, verseStart: 1001003, verseEnd: 1001005, unordered: false, text: 'Light is made' }] });
      expect(sec.questions.map((q: { key: string }) => q.key)).toEqual(['q001', 'q002']);
      expect(sec.questions[0].body).toEqual({ say: 'The lamp was lit.', why: 'It was lit at dusk.' });
      expect(sec.questions[0].data).toEqual({ verses: [{ start: 1001003, end: 1001003 }], answer: true });
      expect(sec.questions[1].body).toBeUndefined(); // no words for this one in any language: left out by the reader
      expect(res.headers['cache-control']).toBe('private, max-age=3600, stale-while-revalidate=86400');
      expect(res.headers.etag).toBeTruthy();
      const again = await request(app).get(`${url}?lang=en&v=1`).set('If-None-Match', res.headers.etag);
      expect(again.status).toBe(304);
    });

    it('gives the blanks of the official version with slips, and the topics, for this section only; the badge gives its slip size', async () => {
      const app = appFor([STEPPED]);
      const res = await request(app).get(`${url}?lang=en&v=1`);
      expect(res.body.section.blanks).toEqual({
        bibleUuid: 'kjv-uuid', bible: 'KJV',
        verses: { 1001001: [{ at: 2, word: 'beginning', weight: 2 }, { at: 3, word: 'God', weight: 3 }], 1001003: [{ at: 3, word: 'light', weight: 2 }] },
        slips: { 1001003: [2, 4] },
      });
      expect(res.body.section.topics).toEqual([
        { key: 't01', sortOrder: 1, text: 'God creates light', verses: [1001002, 1001005], also: [1001003] },
        { key: 't02', sortOrder: 2, verses: [1001004], also: [] },
      ]);
      const flood = await request(app).get('/api/explore/badges/test.genesis/sections/flood?lang=en&v=1');
      expect(Object.keys(flood.body.section.blanks.verses)).toEqual(['1006001']);
      expect(flood.body.section.topics).toBeUndefined();
      const de = await request(app).get(`${url}?lang=de&v=1`);
      expect(de.body.section.blanks).toBeUndefined();
      expect((await request(app).get('/api/explore/badges/test.genesis?lang=en')).body.badge.def.slips).toEqual({ single: 10, words: 3 });
    });

    it('without words in the language (and none in its base language) the questions come without a body', async () => {
      const app = appFor([STEPPED]);
      const de = await request(app).get(`${url}?lang=de&v=1`);
      expect(de.status).toBe(200);
      expect(de.body.section.questions).toHaveLength(2);
      expect(de.body.section.questions.every((q: { body?: unknown }) => q.body === undefined)).toBe(true);
      expect(de.body.section.list).toBeUndefined();
      const base = await request(app).get(`${url}?lang=en-GB&v=1`);
      expect(base.body.section.questions[0].body.say).toBe('The lamp was lit.');
    });

    it('a section of a module without steps is empty, an unknown one is 404, bad parameters are 400', async () => {
      const app = appFor([STEPPED, { ...B, abbr: 'EC', uuid: '00000000-0000-4000-8000-0000000000e4', badgeKey: 'test.other' }]);
      const old = await request(app).get('/api/explore/badges/test.other/sections/creation');
      expect(old.status).toBe(200);
      expect(old.body.section).toMatchObject({ steps: [], questions: [] });
      expect(old.body.section.list).toBeUndefined();
      const missing = await request(app).get('/api/explore/badges/test.genesis/sections/nope');
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('NOT_FOUND');
      expect((await request(app).get('/api/explore/badges/nope/sections/creation')).status).toBe(404);
      expect((await request(app).get(`${url}?v=abc`)).status).toBe(400);
      expect((await request(app).get('/api/explore/badges/test.genesis/sections/Bad%20Key')).status).toBe(400);
      expect((await request(app).get('/api/explore/badges/bad%20key/sections/creation')).status).toBe(400);
    });

    it('is served from memory per badge, section, language and version', async () => {
      const app = appFor([STEPPED]);
      const a = await request(app).get(`${url}?lang=en&v=1`);
      const b = await request(app).get(`${url}?lang=en&v=2`);
      expect(a.body).toEqual(b.body);
      expect(a.headers.etag).toBe(b.headers.etag);
    });
  });

  describe('the catalog of a badge', () => {
    const url = '/api/explore/badges/test.genesis/catalog';

    it('gives entries with their forms by Bible, names in the language, and the spoken words, cached and with an ETag', async () => {
      const app = appFor([STEPPED]);
      const res = await request(app).get(`${url}?lang=en&v=1`);
      expect(res.status).toBe(200);
      expect(res.body.catalog).toEqual({
        badge: 'test.genesis',
        entries: [
          { key: 'god', type: 'person', group: 'God', quiet: true, verses: [1001001, 1001003], name: 'God', forms: { 'kjv-uuid': ['God'], 'bsb-uuid': ['God', 'LORD'] } },
          { key: 'eden', type: 'place', group: 'Places', verses: [1002008], name: 'Eden', forms: { 'kjv-uuid': ['Eden'] } },
        ],
        quotes: [{ key: 's1001003', section: '', verseId: 1001003, speaker: 'god', texts: { 'kjv-uuid': 'Let there be light', 'bsb-uuid': 'Let there be light, he said.' } }],
      });
      expect(res.headers['cache-control']).toBe('private, max-age=3600, stale-while-revalidate=86400');
      expect(res.headers.etag).toBeTruthy();
      expect((await request(app).get(`${url}?lang=en&v=1`).set('If-None-Match', res.headers.etag)).status).toBe(304);
    });

    it('with `bible`: only that Bible\'s forms and quote words', async () => {
      const app = appFor([STEPPED]);
      const res = await request(app).get(`${url}?lang=en&v=1&bible=bsb-uuid`);
      expect(res.status).toBe(200);
      expect(res.body.catalog.entries.map((e: { forms: unknown }) => e.forms)).toEqual([{ 'bsb-uuid': ['God', 'LORD'] }, {}]);
      expect(res.body.catalog.quotes[0].texts).toEqual({ 'bsb-uuid': 'Let there be light, he said.' });
      expect((await request(app).get(`${url}?bible=bad%20uuid`)).status).toBe(400);
    });

    it('names come in the language or its base language, or not at all; the catalog is the same for every language otherwise', async () => {
      const app = appFor([STEPPED]);
      const names = async (q: string) => (await request(app).get(`${url}${q}`)).body.catalog.entries.map((e: { name?: string }) => e.name);
      expect(await names('?lang=pt-BR')).toEqual(['Deus', undefined]);
      expect(await names('?lang=de')).toEqual([undefined, undefined]);
      expect(await names('')).toEqual(['God', 'Eden']);
    });

    it('is served from memory per badge, language and version; a module without a catalog gives none; unknown or bad is 404 or 400', async () => {
      const app = appFor([STEPPED, { ...B, abbr: 'EC', uuid: '00000000-0000-4000-8000-0000000000e4', badgeKey: 'test.other' }]);
      const a = await request(app).get(`${url}?lang=en&v=1`);
      const b = await request(app).get(`${url}?lang=en&v=2`);
      expect(a.headers.etag).toBe(b.headers.etag);
      const empty = await request(app).get('/api/explore/badges/test.other/catalog');
      expect(empty.status).toBe(200);
      expect(empty.body.catalog).toEqual({ badge: 'test.other', entries: [], quotes: [] });
      const missing = await request(app).get('/api/explore/badges/nope/catalog');
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('NOT_FOUND');
      expect((await request(app).get(`${url}?v=abc`)).status).toBe(400);
      expect((await request(app).get('/api/explore/badges/bad%20key/catalog')).status).toBe(400);
    });
  });

  describe('the testing key', () => {
    const post = (app: express.Express, body: unknown) => request(app).post('/api/explore/testing').send(body as object);

    it('right key: ok', async () => {
      const app = appFor([A], { testingKey: 'open-sesame' });
      const res = await post(app, { key: 'open-sesame' });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('wrong, missing or malformed key: the normal not-found answer', async () => {
      const app = appFor([A], { testingKey: () => 'open-sesame' });
      for (const body of [{ key: 'open-sesamf' }, { key: '' }, {}, { key: 5 }, { key: 'x'.repeat(500) }]) {
        const res = await post(app, body);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found' } });
      }
      const bad = await request(app).post('/api/explore/testing').set('Content-Type', 'application/json').send('{not json');
      expect(bad.status).toBe(404);
    });

    it('off (empty or not configured): even an empty or any key is not found', async () => {
      for (const options of [{}, { testingKey: '' }, { testingKey: () => '' }]) {
        const app = appFor([A], options);
        expect((await post(app, { key: '' })).status).toBe(404);
        expect((await post(app, { key: 'anything' })).status).toBe(404);
      }
    });

    it('keeps answering not found after many wrong keys, even for the right one, until the minute passes', async () => {
      const app = appFor([A], { testingKey: 'open-sesame' });
      for (let i = 0; i < 20; i++) await post(app, { key: `wrong-${i}` });
      expect((await post(app, { key: 'open-sesame' })).status).toBe(404);
    });
  });
});
