import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHash } from 'crypto';
import { resolve } from 'path';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { DatabaseManager } from '../DatabaseManager';
import { createSearchRoutes } from '../routes/searchRoutes';
import { TEST_DATA_DIR, TEST_MODULES_DIR } from './testDataDir';

/**
 * Golden pin of the /keyword and /strongs route JSON (task 0279 r3 S2): the shaping logic moved into
 * core's SearchApiService, and the web output must stay byte-identical. Each entry stores status, a
 * sha256 of the exact response body and a few readable fields. Regenerate only on purpose:
 * UPDATE_SEARCH_GOLDEN=1 pnpm --filter @bible/web exec vitest run server/__tests__/searchRoutes.golden.test.ts
 */
const GOLDEN = resolve(__dirname, 'fixtures/searchRoutes.golden.json');
const URLS = [
  '/api/search/keyword?q=love&pageSize=5',
  '/api/search/keyword?q=love',
  '/api/search/keyword?q=faith%20hope&pageSize=20',
  '/api/search/keyword?q=%22in%20the%20beginning%22&pageSize=10',
  '/api/search/keyword?q=lovve&pageSize=10',
  '/api/search/keyword?q=grace&modules=KJV&pageSize=7',
  '/api/search/keyword?q=grace&modules=nosuch%20bible',
  '/api/search/keyword?q=%2Fa%2B%2F',
  '/api/search/keyword?q=lord&pageSize=abc',
  '/api/search/keyword?q=lord&pageSize=99999',
  '/api/search/keyword',
  '/api/search/strongs?number=G25&maxResults=10',
  '/api/search/strongs?number=G25&maxResults=10&includeRelated=true',
  '/api/search/strongs?number=H7225&scope=1&maxResults=20',
  '/api/search/strongs?number=H3068',
  '/api/search/strongs?number=H3068&maxResults=garbage',
  '/api/search/strongs?number=zzz',
  '/api/search/strongs?number=G25&scope=1.5',
  '/api/search/strongs',
];

let db: DatabaseManager;
let app: express.Express;

beforeAll(() => {
  if (!existsSync(resolve(TEST_DATA_DIR, 'main.db'))) throw new Error(`Test data not found at ${TEST_DATA_DIR}`);
  db = new DatabaseManager(TEST_DATA_DIR, TEST_MODULES_DIR);
  const mods = db.getModuleMetadataRepo().getByType('bible');
  if (mods.length > 0) {
    const abbr = (mods[0].abbreviation || mods[0].getAbbreviation()) ?? 'KJV';
    const repo = db.getBibleRepo(abbr);
    if (repo) db.getSearchService()?.addBibleModule(abbr, repo);
  }
  const kjv = db.getBibleRepo('KJV');
  if (kjv) db.getSearchService()?.addBibleModule('KJV', kjv);
  app = express();
  app.use(express.json());
  app.use('/api/search', createSearchRoutes(db, {}));
}, 60_000);

afterAll(() => db.closeAll());

describe('search route golden', { timeout: 120_000 }, () => {
  it('keeps the route JSON identical for fixture queries', async () => {
    const actual: Record<string, { status: number; sha256: string; total?: unknown; totalAvailable?: unknown; first?: unknown }> = {};
    for (const url of URLS) {
      const res = await request(app).get(url);
      actual[url] = {
        status: res.status,
        sha256: createHash('sha256').update(res.text).digest('hex'),
        total: res.body?.total,
        totalAvailable: res.body?.totalAvailable,
        first: res.body?.results?.[0]?.reference ?? res.body?.error?.message,
      };
    }
    if (process.env.UPDATE_SEARCH_GOLDEN) writeFileSync(GOLDEN, JSON.stringify(actual, null, 2) + '\n');
    expect(actual).toEqual(JSON.parse(readFileSync(GOLDEN, 'utf8')));
  });
});
