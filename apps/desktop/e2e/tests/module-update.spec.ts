/**
 * Module update and rollback in the real app (task 0254, round 3).
 *
 * The unified Updates view updates an installed module IN PLACE: the registry row
 * (module_id, module_uuid) is kept, so everything the reader keyed to the module
 * (highlights, bookmarks, verse notes) stays linked. A failed update restores the
 * old version. Neither had an e2e before this spec.
 *
 * One launch, a throwaway profile and a copy of the committed fixture data:
 *  - a local catalog offers KJV 3.2 (correct checksum, John 3:17 text changed) and
 *    Barnes 1.2 (wrong checksum, so it must fail and roll back);
 *  - before updating, a highlight, a bookmark and a verse note are made on KJV;
 *  - after "Update all": KJV is updated in place (same module_id, new version, new
 *    text in the open pane), the highlight, bookmark and note are still there, and
 *    Barnes is reported failed while still installed at its old version, readable,
 *    with no duplicate row.
 */
import { _electron as electron, test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { gzipSync } from 'zlib';
import { createConsoleGuard } from '../fixtures/consoleGuard';
import { dataEnv, usingFixture } from '../fixtures/dataDir';
import { dismissFirstRunDialog } from '../fixtures/electron.fixture';
import { dragAcross, getHighlightInfo, isVisiblyPainted } from '../fixtures/highlight-utils';
import { selectVerse } from '../fixtures/test-utils';

const MAIN_JS = process.env.E2E_MAIN_JS ?? path.resolve(__dirname, '../../out/main/index.js');
const NEW_TEXT_MARK = ' [v3.2 text]';

test.skip(!usingFixture(), 'uses the committed fixture data (KJV 3.1, Barnes 1.1) and edits copies of them');

/** Registry rows of the data dir, read with python (the app's own sqlite is built for Electron). */
function registry(dataDir: string): Array<{ id: number; uuid: string; abbr: string; version: string; type: string }> {
  const py = `
import sqlite3, sys, json
c = sqlite3.connect('file:' + sys.argv[1] + '?mode=ro', uri=True)
print(json.dumps([dict(id=r[0], uuid=r[1], abbr=r[2], version=r[3], type=r[4]) for r in c.execute("select module_id, module_uuid, abbreviation, version, module_type from module_metadata order by module_id")]))`;
  return JSON.parse(execFileSync('python3', ['-c', py, path.join(dataDir, 'main.db')]).toString());
}

/** A newer copy of an installed module file: version bumped, optionally one verse changed. */
function makeNewer(src: string, dest: string, version: string, bumpVerse?: number): void {
  const py = `
import sqlite3, shutil, sys
src, dest, version, verse = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
shutil.copyfile(src, dest)
c = sqlite3.connect(dest)
c.execute("update module_info set content_version = ?", (version,))
if verse:
    c.execute("update bible_verse set text = text || ? where verse_id = ?", ('${NEW_TEXT_MARK}', verse))
c.commit(); c.close()`;
  execFileSync('python3', ['-c', py, src, dest, version, String(bumpVerse ?? 0)]);
}

function uuidOf(file: string): string {
  const py = `
import sqlite3, sys
print(sqlite3.connect(sys.argv[1]).execute("select module_uuid from module_info").fetchone()[0])`;
  return execFileSync('python3', ['-c', py, file]).toString().trim();
}

test('updates a module in place (user data stays linked) and rolls a failed update back', async ({}, testInfo) => {
  test.setTimeout(240_000);
  const root = path.join(os.tmpdir(), 'bible-e2e', `module-update-${testInfo.workerIndex}`);
  fs.rmSync(root, { recursive: true, force: true });
  const userDataDir = path.join(root, 'user');
  fs.mkdirSync(path.join(userDataDir, 'network'), { recursive: true });
  fs.writeFileSync(path.join(userDataDir, 'network', 'config.json'), JSON.stringify({ allowNetwork: true }));
  const data = dataEnv(path.join(root, 'data'));
  const dataDir = data.env.BIBLE_DESKTOP_DATA_DIR!;
  const modDir = path.join(dataDir, 'modules');

  // The offered files: built from copies of the installed ones.
  const offer = path.join(root, 'offer');
  fs.mkdirSync(offer, { recursive: true });
  const kjvNew = path.join(offer, 'kjv-3.2.db');
  const barnesNew = path.join(offer, 'barnes-1.2.db');
  makeNewer(path.join(modDir, 'bible_kjv.db'), kjvNew, '3.2', 43003017);
  makeNewer(path.join(modDir, 'commentary_barnes.db'), barnesNew, '1.2');
  const files: Record<string, { gz: Buffer; sha: string; size: number }> = {};
  for (const [id, file, good] of [['kjv', kjvNew, true], ['barnes', barnesNew, false]] as const) {
    const raw = fs.readFileSync(file);
    files[id] = { gz: gzipSync(raw), sha: good ? createHash('sha256').update(raw).digest('hex') : 'cd'.repeat(32), size: raw.length };
  }
  const uuids = { kjv: uuidOf(kjvNew), barnes: uuidOf(barnesNew) };

  const server = http.createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0]!;
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    if (url === '/catalog.json') {
      const entry = (id: 'kjv' | 'barnes', type: string, name: string, abbr: string, version: string) => ({
        module_id: `${id}-update`, module_uuid: uuids[id], module_type: type, name, abbreviation: abbr, language_code: 'en',
        version, description: `${name} (e2e update)`, license: 'Public Domain', format_version: '0.2',
        download_url: `${base}/${id}.db.gz`, download_size_bytes: files[id]!.gz.length, installed_size_bytes: files[id]!.size,
        checksum: `sha256:${files[id]!.sha}`, features: [], tags: [], recommended: false, created_date: '2026-12-01', updated_date: '2026-12-08',
      });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        repository: { name: 'Update test catalog', abbreviation: 'UPD', version: '1', url: `${base}/catalog.json`, last_updated: '2026-12-08', description: 'e2e', language: 'en' },
        modules: [
          entry('kjv', 'bible', 'King James Version (1769)', 'KJV', '3.2'),
          entry('barnes', 'commentary', "Barnes' Notes", 'Barnes', '1.2'),
        ],
      }));
      return;
    }
    const m = /^\/(kjv|barnes)\.db\.gz$/.exec(url);
    if (m) {
      res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': String(files[m[1]!]!.gz.length) }).end(files[m[1]!]!.gz);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const before = registry(dataDir);
  const kjvBefore = before.find((r) => r.abbr === 'KJV')!;
  const barnesBefore = before.find((r) => r.abbr === 'Barnes')!;
  expect(kjvBefore.version).toBe('3.1');

  const guard = createConsoleGuard();
  const app = await electron.launch({
    args: ['--password-store=basic', '--no-sandbox', '--disable-dev-shm-usage', MAIN_JS],
    env: { ...process.env, NODE_ENV: 'test', ELECTRON_USER_DATA: userDataDir, ...data.env, BIBLE_REMOTE_SEMANTIC_URL: 'none' },
  });
  app.windows().forEach((w) => guard.attach(w));
  app.on('window', (w) => guard.attach(w));

  try {
    const window: Page = await app.firstWindow();
    await window.waitForSelector('[data-testid="app-loaded"]', { timeout: 30_000 });
    await dismissFirstRunDialog(window);
    await expect(window.locator('[data-testid="verse-16"]')).toBeVisible({ timeout: 20_000 });

    // --- User data on the OLD KJV: highlight John 3:16, bookmark John 3:1, a verse note on John 3:1.
    const v16 = window.locator('[data-testid="verse-16"]');
    await v16.scrollIntoViewIfNeeded();
    await dragAcross(window, (await v16.boundingBox())!, 0.1, 0.4);
    await window.getByLabel('Highlight Yellow').click({ force: true, timeout: 10_000 });
    const highlightedBefore = await getHighlightInfo(window);
    expect(highlightedBefore.highlightedCount).toBeGreaterThan(0);
    const highlightedText = highlightedBefore.firstText;

    expect(await selectVerse(window, 1)).toBe(true);
    await window.locator('[data-testid="bookmark-toggle"]').click({ force: true });
    await window.locator('[data-testid="bookmark-add-current"]').click({ force: true });
    await expect(window.locator('[data-testid="verse-1"] .bookmark-indicator')).toHaveCount(1, { timeout: 15_000 });

    await window.locator('[data-testid="verse-1"]').click({ button: 'right', force: true });
    await window.locator('[role="menu"][aria-label="Verse actions"]').getByRole('menuitem', { name: /^Add Note$/ }).click({ force: true });
    const notes = window.locator('[data-testid="notes-pane"]');
    const useFolder = notes.getByRole('button', { name: 'Use This Folder' });
    await expect(notes.locator('.ProseMirror').or(useFolder).first()).toBeVisible({ timeout: 15_000 });
    if (await useFolder.count()) await useFolder.click({ force: true });
    await expect(notes.getByRole('navigation', { name: 'Note path' })).toContainText('John 3:1', { timeout: 15_000 });
    const editor = notes.locator('.ProseMirror');
    await editor.click({ force: true });
    await window.keyboard.type('Linked note written before the update');
    await window.waitForTimeout(2500); // autosave
    // Back to the Bible tab (the Notes pane shares its group).
    await window.locator('.dockview-tab-content', { hasText: /John\s*3/ }).first().click({ force: true });
    await expect(window.locator('[data-testid="verse-17"]')).toBeVisible({ timeout: 15_000 });
    await expect(window.locator('[data-testid="verse-17"]')).not.toContainText(NEW_TEXT_MARK.trim());

    // --- Register the local catalog and look for updates.
    await window.evaluate(async (url) => {
      const api = (globalThis as unknown as { electron: { moduleManager: { init(): Promise<unknown>; addRepository(n: string, u: string, t: string, a?: string): Promise<unknown> } } }).electron;
      await api.moduleManager.init();
      await api.moduleManager.addRepository('Update test catalog', url, 'third_party', 'UPD');
    }, `${base}/catalog.json`);
    await window.evaluate(() => globalThis.dispatchEvent(new CustomEvent('command:app:checkForUpdates')));
    await expect(window.getByTestId('updates-dialog')).toBeVisible();
    await window.getByTestId('updates-check').click();
    await expect(window.getByTestId('updates-item-KJV')).toBeVisible({ timeout: 20_000 });
    await expect(window.getByTestId('updates-item-Barnes')).toBeVisible();
    await expect(window.getByTestId('updates-item-KJV')).toContainText('3.1');
    await expect(window.getByTestId('updates-item-KJV')).toContainText('3.2');
    await window.screenshot({ path: path.join(testInfo.outputDir, 'updates-offered.png') });

    // --- Update all: KJV succeeds, Barnes (wrong checksum) fails and rolls back.
    await window.getByTestId('updates-install').click();
    await expect(window.getByTestId('updates-status-KJV')).toHaveAttribute('data-status', 'updated', { timeout: 60_000 });
    await expect(window.getByTestId('updates-status-Barnes')).toHaveAttribute('data-status', 'failed', { timeout: 60_000 });
    await expect(window.getByTestId('updates-finished')).toBeVisible();
    await window.screenshot({ path: path.join(testInfo.outputDir, 'updates-result.png') });

    // Registry: KJV in place (same id and uuid, new version, one row); Barnes untouched.
    const after = registry(dataDir);
    const kjvAfter = after.filter((r) => r.abbr === 'KJV');
    expect(kjvAfter).toHaveLength(1);
    expect(kjvAfter[0]).toMatchObject({ id: kjvBefore.id, uuid: kjvBefore.uuid, version: '3.2' });
    const barnesAfter = after.filter((r) => r.abbr === 'Barnes');
    expect(barnesAfter).toHaveLength(1);
    expect(barnesAfter[0]).toMatchObject({ id: barnesBefore.id, uuid: barnesBefore.uuid, version: '1.1' });
    expect(after).toHaveLength(before.length);

    // Close the dialog: the open Bible pane shows the NEW text, and the user data is still linked.
    await window.getByTestId('updates-close').click();
    await expect(window.locator('[data-testid="verse-17"]')).toContainText(NEW_TEXT_MARK.trim(), { timeout: 20_000 });
    await expect.poll(async () => (await getHighlightInfo(window)).highlightedCount, { timeout: 15_000 }).toBeGreaterThan(0);
    const highlightedAfter = await getHighlightInfo(window);
    expect(highlightedAfter.firstText).toBe(highlightedText);
    expect(isVisiblyPainted(highlightedAfter.firstBackground)).toBe(true);
    await expect(window.locator('[data-testid="verse-1"] .bookmark-indicator')).toHaveCount(1);
    await window.screenshot({ path: path.join(testInfo.outputDir, 'after-update-linked.png') });

    // Search still works on the updated Bible. Search keeps its own handle on the
    // default Bible, which the update closed; it must reopen the new file rather
    // than fail with "The database connection is not open".
    const search = await window.evaluate(async () => {
      const api = (globalThis as unknown as { electron: { search: { performSearch(q: string, o: unknown): Promise<{ ok: boolean; value?: Array<{ verseId: number }>; error?: { message: string } }> } } }).electron;
      const r = await api.search.performSearch('God so loved the world', { scope: 'currentModule', maxResults: 50, autoFuzzy: true });
      return { ok: r.ok, error: r.error?.message, verseIds: (r.value ?? []).map((v) => v.verseId) };
    });
    expect(search.error).toBeUndefined();
    expect(search.ok).toBe(true);
    expect(search.verseIds).toContain(43003016);

    // The verse note is still there: the verse menu now offers Edit Note (it knows the note) and opens the same text.
    expect(await selectVerse(window, 1)).toBe(true);
    await window.locator('[data-testid="verse-1"]').click({ button: 'right', force: true });
    await window.locator('[role="menu"][aria-label="Verse actions"]').getByRole('menuitem', { name: /^Edit Note$/ }).click({ force: true });
    await expect(window.locator('[data-testid="notes-pane"] .ProseMirror')).toContainText('Linked note written before the update', { timeout: 15_000 });

    // Persisted, not just in memory: the module files on disk are the new KJV and the old Barnes.
    const kjvFile = execFileSync('python3', ['-c', "import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute(\"select content_version from module_info\").fetchone()[0])", path.join(modDir, 'bible_kjv.db')]).toString().trim();
    expect(kjvFile).toBe('3.2');
    const barnesFile = execFileSync('python3', ['-c', "import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute(\"select content_version from module_info\").fetchone()[0])", path.join(modDir, 'commentary_barnes.db')]).toString().trim();
    expect(barnesFile).toBe(barnesBefore.version); // rolled back: the old file, still readable
    expect(fs.readdirSync(modDir).filter((n) => /barnes/i.test(n))).toEqual(['commentary_barnes.db']); // no staged leftovers
  } finally {
    await app.close().catch(() => undefined);
    server.close();
    data.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  }
  guard.assertClean();
});
