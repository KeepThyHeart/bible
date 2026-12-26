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
import { createExploreRoutes } from './explore/routes';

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
const B: ExploreSpec = {
  abbr: 'EB', uuid: '00000000-0000-4000-8000-0000000000e2', badgeKey: 'test.genesis',
  titles: { en: 'Genesis (second module)' },
};

describe('Explore routes', () => {
  const dirs: string[] = [];
  const managers: DatabaseManager[] = [];

  function appFor(specs: ExploreSpec[]): express.Express {
    const dir = buildDataDir(specs);
    dirs.push(dir);
    const db = new DatabaseManager(dir, dir);
    managers.push(db);
    const app = express();
    app.use('/api/explore', createExploreRoutes(db));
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
});
