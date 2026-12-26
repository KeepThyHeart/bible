/**
 * Memory performance E2E (task 0219, rewritten in 0287 for the one-Home layout). Skipped unless `MEMORY_PERF=1`.
 *
 * Seeds 300 verses over the module bridge (ranges of John 3 and Psalm 23 from the committed fixture) into two
 * lists, practices 40 of them through the API, then opens a list page and goes back to Home five times, opens
 * three verse pages from Home, starts a practice from the Start card twice, changes the list picker of All verses
 * five times and leaves and reopens Memory twice. The UI's own marks (`packages/memory/src/ui/perf.ts`) do the
 * timing: `memory:screen:<view name>` measures (home, list, verse, practice), and `window.__memoryPerf`
 * (requests, long tasks).
 *
 * It prints one table (median and p95 per screen, requests per switch, long tasks). Set `MEMORY_PERF_OUT`
 * to also write the numbers as JSON. With `MEMORY_PERF_AFTER=1` it asserts p95 under 100 ms and 0 requests
 * per switch after the first load.
 */

import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/electron.fixture';

const ENABLED = Boolean(process.env.MEMORY_PERF);
const AFTER = Boolean(process.env.MEMORY_PERF_AFTER);
const OUT = process.env.MEMORY_PERF_OUT;
const TOTAL_VERSES = 300;
const PRACTICED = 40;
const CYCLES = 5;

function memory(window: Page) {
  return window.locator('section[data-app="memory"]');
}

async function openMemory(window: Page) {
  await window.locator('[data-app-id="memory"]').first().click();
  const mem = memory(window);
  await expect(mem.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  return mem;
}

async function closeMemory(window: Page) {
  // Leaving Memory = opening another app on the rail; Escape-free and layout independent.
  const other = window.locator('.kth-app-rail button[data-app-id]:not([data-app-id="memory"])').first();
  await other.click();
  await expect(memory(window)).toBeHidden();
}

async function memoryCall<T = any>(window: Page, method: string, args?: unknown): Promise<T> {
  return window.evaluate(
    async ({ method, args }) => {
      const modules = (globalThis as any).electron.modules;
      const r = await modules.invoke('memory', method, ...(args === undefined ? [] : [args]));
      if (r && typeof r === 'object' && 'ok' in r) {
        if (!r.ok) throw new Error(`memory.${method}: ${r.error?.message ?? 'failed'}`);
        return r.value;
      }
      return r;
    },
    { method, args },
  );
}

/** Distinct references inside John 3 (36 verses) and Psalm 23 (6 verses), short ranges first. */
function references(count: number): string[] {
  const refs: string[] = [];
  for (let span = 0; span < 12 && refs.length < count; span++) {
    for (let s = 1; s <= 36 - span && refs.length < count; s++) refs.push(span === 0 ? `John 3:${s}` : `John 3:${s}-${s + span}`);
    for (let s = 1; s <= 6 - span && refs.length < count; s++) refs.push(span === 0 ? `Psalm 23:${s}` : `Psalm 23:${s}-${s + span}`);
  }
  return refs.slice(0, count);
}

async function practiceByApi(window: Page, passageId: number): Promise<void> {
  let session = await memoryCall(window, 'startSession', { passageId, rung: 'blanks', tier: 0 });
  for (let i = 0; i < 20; i++) {
    const step = session.step;
    if (!step) return;
    let answer: unknown;
    if (step.kind === 'blanks') {
      const words = (step.blanks as Array<{ verseId: number; indices: number[] }>).flatMap((b) => {
        const verse = (step.verses as Array<{ verseId: number; words: string[] }>).find((v) => v.verseId === b.verseId)!;
        return b.indices.map((index) => verse.words[index]!);
      });
      answer = { kind: 'blanks', words };
    } else if (step.kind === 'firstletters') {
      answer = { kind: 'firstletters', words: step.verse.words };
    } else {
      await memoryCall(window, 'endSession', { sessionId: session.sessionId });
      return;
    }
    const reply = await memoryCall(window, 'submitStep', { sessionId: session.sessionId, answer });
    if (reply.summary) return;
    session = reply.session;
  }
}

interface Sample {
  step: string;
  screen: string;
  ms: number;
  requests: number;
  longTasks: number;
  longTaskMaxMs: number;
}

/** Reads the UI's counters and the last `memory:screen:<name>` measure. */
async function read(window: Page, screen: string) {
  return window.evaluate((name) => {
    const c = (window as any).__memoryPerf ?? { requests: 0, longTasks: 0, longTaskMaxMs: 0 };
    const entries = performance.getEntriesByName(`memory:screen:${name}`);
    const last = entries[entries.length - 1];
    return { requests: c.requests as number, longTasks: c.longTasks as number, longTaskMaxMs: c.longTaskMaxMs as number, count: entries.length, ms: last ? last.duration : -1 };
  }, screen);
}

/** Runs `action`, waits for the next `memory:screen:<screen>` measure and returns it with the counter deltas. */
async function timed(window: Page, step: string, screen: string, action: () => Promise<void>): Promise<Sample> {
  const before = await read(window, screen);
  await action();
  await window.waitForFunction(
    ({ name, count }) => performance.getEntriesByName(`memory:screen:${name}`).length > count,
    { name: screen, count: before.count },
    { timeout: 15_000 },
  );
  const after = await read(window, screen);
  return {
    step,
    screen,
    ms: after.ms,
    requests: after.requests - before.requests,
    longTasks: after.longTasks - before.longTasks,
    longTaskMaxMs: after.longTaskMaxMs,
  };
}

function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
}

// Same opt-out as memory.spec.ts (opening Memory logs `No available adapters.`; see the TODO there).
test.use({ failOnConsoleProblems: false });

test.describe('Memory performance', () => {
  test.skip(!ENABLED, 'set MEMORY_PERF=1 to run');
  test.setTimeout(20 * 60_000);

  test('home and list page cycle, verse pages, practice start, list picker, reopen', async ({ window }) => {
    const refs = references(TOTAL_VERSES);
    const listA = (await memoryCall<{ lists: Array<{ id: number; name: string }> }>(window, 'createList', { name: 'Perf A' })).lists.find((l) => l.name === 'Perf A')!.id;
    const listB = (await memoryCall<{ lists: Array<{ id: number; name: string }> }>(window, 'createList', { name: 'Perf B' })).lists.find((l) => l.name === 'Perf B')!.id;
    const ids: number[] = [];
    for (const [i, reference] of refs.entries()) {
      const reply = await memoryCall<{ passage: { id: number } }>(window, 'addPassage', { reference, collectionId: i % 2 === 0 ? listA : listB });
      ids.push(reply.passage.id);
    }
    for (const id of ids.slice(0, PRACTICED)) await practiceByApi(window, id);

    // Auto has nothing to offer once the day's three new verses are started, so the Start card runs Custom (no daily cap).
    await memoryCall(window, 'setPracticeSettings', { settings: { minutes: 10, mode: 'custom', verses: 'both', activities: ['ordering', 'refmatch', 'blanks', 'firstletters', 'refprovide'], lists: null } });
    const samples: Sample[] = [];
    let mem = await openMemory(window);
    await expect(mem.locator('.sm-listcard').first()).toBeVisible();
    await window.evaluate(() => performance.clearMeasures());

    const card = (name: string) => mem.locator('.sm-listcard', { has: window.locator('.sm-listcard-name', { hasText: new RegExp(`^${name}$`) }) }).locator('.sm-listcard-name');
    const back = mem.getByRole('button', { name: 'Back to all lists' });
    for (let cycle = 0; cycle < CYCLES; cycle++) {
      for (const name of ['Perf A', 'Perf B']) {
        const open = await timed(window, 'open list page', 'list', () => card(name).click());
        samples.push({ ...open, step: cycle === 0 ? 'first open list page' : 'open list page' });
        const home = await timed(window, 'back to Home', 'home', () => back.click());
        samples.push({ ...home, step: cycle === 0 ? 'first back to Home' : 'back to Home' });
      }
    }

    for (let i = 0; i < 3; i++) {
      const open = mem.locator('tbody tr.sm-verse-row').nth(i * 7).locator('button.sm-verse-ref');
      samples.push(await timed(window, 'verse page', 'verse', () => open.click()));
      const backBtn = mem.locator('button.kth-back');
      await timed(window, 'back from verse page', 'home', () => backBtn.click());
    }

    for (let i = 0; i < 2; i++) {
      const start = mem.getByRole('button', { name: 'Start', exact: true });
      if ((await start.count()) === 0) break;
      const before = await read(window, 'practice');
      await start.click();
      await expect(mem.locator('.sm-practice, [data-view="practice"], .sm-step').first()).toBeVisible({ timeout: 15_000 });
      const after = await read(window, 'practice');
      samples.push({ step: 'practice start', screen: 'practice', ms: after.ms, requests: after.requests - before.requests, longTasks: after.longTasks - before.longTasks, longTaskMaxMs: after.longTaskMaxMs });
      await window.keyboard.press('Escape');
    }

    const filter = mem.getByRole('combobox', { name: 'List' });
    if ((await filter.count()) > 0) {
      // All lists, then the two lists that hold verses (the empty Default list would show no rows).
      const options = await filter.locator('option').evaluateAll((os) => os.filter((o) => /^(All lists|Perf )/.test(o.textContent ?? '')).map((o) => (o as HTMLOptionElement).value));
      for (let i = 0; i < 5; i++) {
        const value = options[(i + 1) % options.length]!; // starts on a change from All lists
        const before = await read(window, 'home');
        const t0 = Date.now();
        await filter.selectOption(value);
        await expect(mem.locator('.sm-verse-row').first()).toBeVisible();
        const after = await read(window, 'home');
        samples.push({ step: 'list picker', screen: 'home', ms: Date.now() - t0, requests: after.requests - before.requests, longTasks: after.longTasks - before.longTasks, longTaskMaxMs: after.longTaskMaxMs });
      }
    }

    for (let i = 0; i < 2; i++) {
      await closeMemory(window);
      const before = await read(window, 'home');
      const t0 = Date.now();
      mem = await openMemory(window);
      const wall = Date.now() - t0;
      const after = await read(window, 'home');
      samples.push({ step: 'reopen Memory', screen: 'home', ms: after.ms >= 0 ? after.ms : wall, requests: after.requests - before.requests, longTasks: after.longTasks - before.longTasks, longTaskMaxMs: after.longTaskMaxMs });
    }

    // --- report -------------------------------------------------------------------------------
    const groups = new Map<string, Sample[]>();
    for (const s of samples) groups.set(`${s.step} (${s.screen})`, [...(groups.get(`${s.step} (${s.screen})`) ?? []), s]);
    const rows = [...groups.entries()].map(([name, list]) => ({
      name,
      n: list.length,
      medianMs: quantile(list.map((s) => s.ms), 0.5),
      p95Ms: quantile(list.map((s) => s.ms), 0.95),
      requestsPerSwitch: list.reduce((a, s) => a + s.requests, 0) / list.length,
      longTasks: list.reduce((a, s) => a + s.longTasks, 0),
      longTaskMaxMs: Math.max(0, ...list.map((s) => s.longTaskMaxMs)),
    }));
    const lines = ['| step | n | median ms | p95 ms | requests / switch | long tasks | max long task ms |', '|---|---:|---:|---:|---:|---:|---:|'];
    for (const r of rows) lines.push(`| ${r.name} | ${r.n} | ${r.medianMs.toFixed(0)} | ${r.p95Ms.toFixed(0)} | ${r.requestsPerSwitch.toFixed(1)} | ${r.longTasks} | ${r.longTaskMaxMs.toFixed(0)} |`);
    // eslint-disable-next-line no-console
    console.log(`\n${lines.join('\n')}\n`);
    if (OUT) writeFileSync(OUT, JSON.stringify({ verses: TOTAL_VERSES, practiced: PRACTICED, rows, samples }, null, 2));

    if (AFTER) {
      for (const r of rows.filter((x) => x.name.startsWith('open list page') || x.name.startsWith('back to Home'))) {
        expect(r.p95Ms, `${r.name} p95`).toBeLessThan(100);
        // The speech probe is counted separately as background work.
        expect(r.requestsPerSwitch, `${r.name} requests per switch`).toBe(0);
      }
    }
  });
});
