import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createHash } from 'crypto';
import { gunzipSync } from 'zlib';
import BetterSqlite3 from 'better-sqlite3-web';
import { createOfflineRoutes } from '../routes/offlineRoutes';
import { parseAssetIndex } from '../../../../packages/core/src/assets/manifest';
import type { SiteSettings } from '../siteSettings';

let root: string;
let fakeDb: any;
const hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const mod = (moduleType: string, abbreviation: string, name: string, file: string) =>
  ({ moduleType, abbreviation, moduleName: name, languageCode: 'en', databasePath: file, getAbbreviation: () => abbreviation });

const settings: SiteSettings = {
  bibles: { modules: { KJV: { active: true, shortName: 'KJV', title: 'King James' } }, sections: [] },
  commentaries: { modules: {}, sections: [] },
  dictionaries: { modules: { WEB: { active: true } }, sections: [] },
};

const app = () => {
  const a = express();
  a.use('/api/offline', createOfflineRoutes(fakeDb, settings, () => true));
  return a;
};
const binary = (res: any, cb: (e: Error | null, b: Buffer) => void) => {
  const c: Buffer[] = [];
  res.on('data', (d: Buffer) => c.push(d));
  res.on('end', () => cb(null, Buffer.concat(c)));
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'offline-full-'));
  mkdirSync(join(root, 'modules'), { recursive: true });
  // The Bible has an extra interlinear table that the lite copy drops and the full variant keeps.
  const b = new BetterSqlite3(join(root, 'modules', 'kjv.db'));
  b.exec('CREATE TABLE module_info (module_name TEXT); CREATE TABLE schema_version (v INTEGER);');
  b.exec("INSERT INTO module_info VALUES ('x'); INSERT INTO schema_version VALUES (1);");
  b.exec('CREATE TABLE bible_verse (verse_id INTEGER PRIMARY KEY, text TEXT); CREATE TABLE interlinear_word (id INTEGER PRIMARY KEY, w TEXT)');
  b.exec("INSERT INTO bible_verse (text) VALUES ('In the beginning'); INSERT INTO interlinear_word (w) VALUES ('bereshit')");
  b.close();
  const d = new BetterSqlite3(join(root, 'modules', 'web.db'));
  d.exec('CREATE TABLE module_info (module_name TEXT); CREATE TABLE schema_version (v INTEGER);');
  d.exec("INSERT INTO module_info VALUES ('x'); INSERT INTO schema_version VALUES (1);");
  d.exec("CREATE TABLE dictionary_entry (entry_id INTEGER PRIMARY KEY, word TEXT, definition TEXT, usage_notes TEXT); INSERT INTO dictionary_entry (word, definition) VALUES ('a','b')");
  d.close();
  const mods = [mod('bible', 'KJV', 'King James', 'kjv.db'), mod('dictionary', 'WEB', 'Webster', 'web.db')];
  fakeDb = { dataDir: root, getModuleMetadataRepo: () => ({ getAll: () => mods }), resolveModulePath: (p: string) => join(root, 'modules', p) };
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const stable = (text: string) => text.replace(/"generatedAt":"[^"]*"/, '"generatedAt":"-"');

describe('offline manifest variant=full', { timeout: 60_000 }, () => {
  it('is unchanged without the parameter: lite versions, plain URLs, identical bytes between calls', async () => {
    const a = (await request(app()).get('/api/offline/manifest')).text;
    const b = (await request(app()).get('/api/offline/manifest')).text;
    expect(stable(a)).toBe(stable(b));
    expect(a).not.toContain('variant');
    const body = JSON.parse(a);
    for (const asset of body.assets) {
      expect(asset.version).toMatch(/^s[0-9a-f]{16}$/);
      expect(asset.files[0].url).toBe(`files/${asset.id}/${asset.version}/${encodeURIComponent(asset.files[0].path)}`);
    }
    // Any other value of the parameter is the default too.
    expect(stable((await request(app()).get('/api/offline/manifest?variant=lite')).text)).toBe(stable(a));
  });

  it('lists the full Bible (source database, interlinear kept) and serves exactly those bytes', async () => {
    const lite = (await request(app()).get('/api/offline/manifest')).body.assets.find((x: any) => x.id === 'module.kjv');
    const res = await request(app()).get('/api/offline/manifest?variant=full');
    expect(res.status).toBe(200);
    const parsed = parseAssetIndex(res.body, 'https://example.test/api/offline/manifest?variant=full');
    expect(parsed.rejected).toEqual([]);
    const kjv = res.body.assets.find((x: any) => x.id === 'module.kjv');
    expect(kjv.version).toMatch(/^f[0-9a-f]{16}$/);
    expect(kjv.version).not.toBe(lite.version);
    expect(kjv.files[0].url).toMatch(/\?variant=full$/);
    expect(kjv.meta.storedSize).toBe(readFileSync(join(root, 'modules', 'kjv.db')).length);

    const file = await request(app()).get(`/api/offline/${kjv.files[0].url}`).buffer(true).parse(binary);
    expect(file.status).toBe(200);
    expect(hex(file.body)).toBe(kjv.files[0].sha256);
    expect(gunzipSync(file.body).equals(readFileSync(join(root, 'modules', 'kjv.db')))).toBe(true);
    // The lite URL no longer answers for the full version, and the other way round.
    expect((await request(app()).get(`/api/offline/files/module.kjv/${kjv.version}/KJV.db.gz`)).status).toBe(404);
  });

  it('lists non-Bible modules identically in both variants apart from the version prefix and URL query', async () => {
    const lite = (await request(app()).get('/api/offline/manifest')).body.assets.find((x: any) => x.id === 'module.web');
    const full = (await request(app()).get('/api/offline/manifest?variant=full')).body.assets.find((x: any) => x.id === 'module.web');
    expect(full.files[0].sha256).toBe(lite.files[0].sha256);
    expect(full.size).toBe(lite.size);
    expect(full.version.slice(1)).toBe(lite.version.slice(1));
    const file = await request(app()).get(`/api/offline/${full.files[0].url}`).buffer(true).parse(binary);
    expect(file.status).toBe(200);
  });
});
