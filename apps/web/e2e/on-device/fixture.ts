/**
 * Harness for the on-device project: one browser context kept for a whole spec file (the module pool lives in the
 * context's OPFS), a guard that records every request to `/api`, and the seeding of the pool through the phone
 * backend worker's own import control calls (`svc: 'local'` importBegin / importChunk / importEnd).
 */
import { chromium, devices, expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { join } from 'path';
import { tmpdir } from 'os';
import { buildPoolFiles, type PoolFile } from './modules';

/** Everything the page asked the network for that is not the app's own static files. */
export interface Guard {
  api: string[];
  /** `api.length` when the app finished booting (`mark()`); pane tests only judge requests after it, the boot test judges all. */
  booted: number;
  mark(): void;
  foreign: string[];
  consoleErrors: string[];
}

export function attachGuard(context: BrowserContext, origin: string): Guard {
  const guard: Guard = { api: [], booted: 0, mark() { guard.booted = guard.api.length; }, foreign: [], consoleErrors: [] };
  context.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (url.origin !== origin) guard.foreign.push(req.url());
    else if (url.pathname.startsWith('/api')) guard.api.push(`${req.method()} ${url.pathname}${url.search}`);
  });
  context.on('page', (page) => {
    page.on('console', (m) => {
      if (m.type() === 'error') guard.consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => guard.consoleErrors.push(`pageerror: ${e.message}`));
  });
  return guard;
}

/**
 * Before any page script runs: remember the phone backend worker the app starts, so the test can talk to the SAME
 * worker (the sahpool is exclusive: a second worker could not open it).
 */
export const CAPTURE_WORKER_SCRIPT = `
(() => {
  const Orig = window.Worker;
  window.Worker = class extends Orig {
    constructor(url, opts) {
      super(url, opts);
      if (String(url).includes('localBackend')) window.__localWorker = this;
    }
  };
})();`;

const SEED_FN = `
async (files) => {
  const w = window.__localWorker;
  if (!w) throw new Error('the phone backend worker was not started (is this the android build?)');
  let id = 1_000_000_000;
  const call = (op, args, transfer) => new Promise((resolve, reject) => {
    const my = id++;
    const on = (e) => {
      if (!e.data || e.data.id !== my) return;
      w.removeEventListener('message', on);
      e.data.ok ? resolve(e.data.value) : reject(new Error(JSON.stringify(e.data.error)));
    };
    w.addEventListener('message', on);
    w.postMessage({ id: my, svc: 'local', op, args }, transfer ?? []);
  });
  const out = [];
  for (const f of files) {
    const bytes = new Uint8Array(await (await fetch('/__fixture/' + f)).arrayBuffer());
    const { handle } = await call('importBegin', [f]);
    for (let off = 0; off < bytes.length; off += 1 << 20) {
      const chunk = bytes.slice(off, off + (1 << 20));
      await call('importChunk', [handle, chunk], [chunk.buffer]);
    }
    out.push(await call('importEnd', [handle]));
  }
  return out;
}`;

/** Serves the pool files to the page at `/__fixture/<name>` (the app's own origin, so it is not a foreign request). */
export async function serveFixtures(context: BrowserContext, files: PoolFile[]): Promise<void> {
  const byName = new Map(files.map((f) => [f.name, f.bytes]));
  await context.route('**/__fixture/*', async (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() ?? '');
    const bytes = byName.get(name);
    if (!bytes) return route.fulfill({ status: 404, body: 'no such fixture' });
    await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(bytes) });
  });
}

export function makePoolFiles(): PoolFile[] {
  return buildPoolFiles(join(tmpdir(), `kth-on-device-${process.pid}`));
}

/** Imports every file into the pool through the app's own worker. Returns the worker's answers. */
export async function seedPool(page: Page, files: PoolFile[]): Promise<unknown[]> {
  return page.evaluate(`(${SEED_FN})(${JSON.stringify(files.map((f) => f.name))})`) as Promise<unknown[]>;
}

/** The browser profile (OPFS holds the module pool) that globalSetup seeds once and every test then reuses. */
export const PROFILE_DIR = join(import.meta.dirname, '..', '.data', 'on-device-profile');

/** Launches Chromium on the persistent profile, with the Pixel 5 profile and the guard attached. */
export async function launchDevice(baseURL: string): Promise<{ context: BrowserContext; page: Page; guard: Guard }> {
  const context = await chromium.launchPersistentContext(PROFILE_DIR, { ...devices['Pixel 5'], headless: true, baseURL });
  const guard = attachGuard(context, new URL(baseURL).origin);
  // No server exists: a request to /api is recorded (the tests fail on it) and then refused, as on a phone.
  await context.route('**/api/**', (route) => route.abort('connectionrefused'));
  await context.addInitScript(CAPTURE_WORKER_SCRIPT);
  const page = await context.newPage();
  return { context, page, guard };
}

interface Device {
  page: Page;
  guard: Guard;
  context: BrowserContext;
}

/** `test` with a `device` fixture: a fresh launch of the seeded profile for each test. */
export const test = base.extend<{ device: Device }>({
  // eslint-disable-next-line no-empty-pattern
  device: async ({}, use, testInfo) => {
    const baseURL = testInfo.project.use.baseURL as string;
    const d = await launchDevice(baseURL);
    await use(d);
    await d.context.close();
  },
});

export { expect };
export type { Page };
