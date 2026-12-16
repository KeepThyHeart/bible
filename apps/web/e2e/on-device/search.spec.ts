/**
 * On-device keyword and Strong's search (task 0279 round 3, P6.1) on the phone build with no server: the worker builds
 * the KJV index into the module pool on the first search and answers from it. Calls go to the app's own backend worker
 * (the same envelope the UI client posts); every test also asserts that nothing asked `/api`.
 *
 * Runs after `on-device.spec.ts` (alphabetical, one worker) on the profile that file's globalSetup seeded; the module
 * update test puts the original KJV back before it ends.
 */
import { copyFileSync, mkdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import Database from 'better-sqlite3-web';
import { test, expect, seedPool, serveFixtures, type Page } from './fixture';

const FIXTURE_KJV = resolve(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'bible-data', 'modules', 'bible_kjv.db');

interface Row { verseId: number; reference: string; module: string; snippet?: string }
interface KeywordResult { results: Row[]; total: number; totalAvailable: number; bookCounts: Record<string, number> }

const JOHN_3_16 = 43003016;
const GEN_1_1 = 1001001;

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('.app', { timeout: 60_000 });
  await page.waitForFunction(() => !!(window as unknown as { __localWorker?: unknown }).__localWorker, undefined, { timeout: 30_000 });
}

/** One request to the phone backend worker (the UI client's envelope). Resolves the value or rejects with the error body. */
async function rpc<T>(page: Page, svc: string, op: string, args: unknown[] = []): Promise<T> {
  return page.evaluate(
    ([svcName, opName, argList]) =>
      new Promise((resolveCall, reject) => {
        const w = (window as unknown as { __localWorker: Worker }).__localWorker;
        const id = 2_000_000_000 + Math.floor(Math.random() * 1_000_000);
        const on = (e: MessageEvent): void => {
          if (!e.data || e.data.id !== id) return;
          w.removeEventListener('message', on);
          e.data.ok ? resolveCall(e.data.value) : reject(new Error(JSON.stringify(e.data.error)));
        };
        w.addEventListener('message', on);
        w.postMessage({ id, svc: svcName, op: opName, args: argList });
      }),
    [svc, op, args] as [string, string, unknown[]],
  ) as Promise<T>;
}

test.afterEach(async ({ device }) => {
  expect(device.guard.api, 'requests to /api during the search test').toEqual([]);
});

test('keyword: "love" in KJV builds the index on the phone and finds John 3:16 area verses', async ({ device: { page } }) => {
  await boot(page);
  const res = await rpc<KeywordResult>(page, 'search', 'keywordSearch', ['love', ['KJV']]);
  expect(res.totalAvailable).toBeGreaterThan(5);
  expect(res.results.length).toBeGreaterThan(0);
  expect(res.results.every((r) => r.module === 'KJV')).toBe(true);
  expect(Object.values(res.bookCounts).reduce((a, b) => a + b, 0)).toBeGreaterThan(5);
  expect(await rpc<string>(page, 'local', 'searchIndexStatus', ['KJV'])).toBe('ready');
  // The index file is not a module: the library still lists exactly the modules that were installed.
  const files = (await rpc<Array<{ file: string }>>(page, 'local', 'status')).map((m) => m.file);
  expect(files.some((f) => f.includes('kwi'))).toBe(false);
});

test('keyword: a phrase finds John 3:16, a nonsense word finds nothing', async ({ device: { page } }) => {
  await boot(page);
  const phrase = await rpc<KeywordResult>(page, 'search', 'keywordSearch', ['"God so loved the world"', ['KJV'], { pageSize: 50 }]);
  expect(phrase.results.map((r) => r.verseId)).toContain(JOHN_3_16);
  const none = await rpc<KeywordResult>(page, 'search', 'keywordSearch', ['zzzqqqxxx', ['KJV']]);
  expect(none.results).toEqual([]);
  // A pattern search is refused, as on the web.
  await expect(rpc(page, 'search', 'keywordSearch', ['/lov.d/', ['KJV']])).rejects.toThrow(/invalid_input/);
});

test("Strong's: H7225 finds Genesis 1:1", async ({ device: { page } }) => {
  await boot(page);
  const res = await rpc<{ results: Row[]; totalAvailable: number }>(page, 'search', 'strongsSearch', ['H7225', { modules: ['KJV'] }]);
  expect(res.results.map((r) => r.verseId)).toContain(GEN_1_1);
  expect(res.totalAvailable).toBeGreaterThan(0);
});

test('module update: the index is rebuilt for the new revision and the old one goes', async ({ device: { context, page } }) => {
  await boot(page);
  // Make sure the original's index exists.
  await rpc(page, 'search', 'keywordSearch', ['love', ['KJV']]);

  // A new revision of KJV: new digest and version, and one verse that now holds a word nothing else has.
  const dir = join(tmpdir(), `kth-search-update-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'KJV.db');
  copyFileSync(FIXTURE_KJV, path);
  const db = new Database(path);
  db.prepare('UPDATE module_info SET content_sha256 = ?, content_version = ?').run('f'.repeat(64), '9.9.9');
  db.prepare("UPDATE bible_verse SET text = text || ' zyxwvutsr' WHERE verse_id = ?").run(GEN_1_1);
  db.close();
  const updated = { name: 'KJV.db', bytes: new Uint8Array(readFileSync(path)) };
  const original = { name: 'KJV.db', bytes: new Uint8Array(readFileSync(FIXTURE_KJV)) };

  try {
    await serveFixtures(context, [updated]);
    const [info] = (await seedPool(page, [updated])) as Array<{ state?: string }>;
    expect(info.state).toBe('ok');
    expect(await rpc<string>(page, 'local', 'searchIndexStatus', ['KJV'])).toBe('unbuilt');
    const res = await rpc<KeywordResult>(page, 'search', 'keywordSearch', ['zyxwvutsr', ['KJV']]);
    expect(res.results.map((r) => r.verseId)).toEqual([GEN_1_1]);
    expect(await rpc<string>(page, 'local', 'searchIndexStatus', ['KJV'])).toBe('ready');
  } finally {
    // Put the seeded module back for whatever runs next, and give it its index again.
    await serveFixtures(context, [original]);
    await seedPool(page, [original]);
  }
  const back = await rpc<KeywordResult>(page, 'search', 'keywordSearch', ['love', ['KJV']]);
  expect(back.totalAvailable).toBeGreaterThan(5);
  expect((await rpc<KeywordResult>(page, 'search', 'keywordSearch', ['zyxwvutsr', ['KJV']])).results).toEqual([]);
});
