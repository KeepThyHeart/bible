/**
 * Seeds the browser profile once per run: starts the app on a fresh profile, imports the fixture modules through the
 * phone backend worker, and closes the browser so the OPFS pool is flushed to disk for the tests to reuse.
 * Runs after `webServer` is up.
 */
import { rmSync } from 'fs';
import type { FullConfig } from '@playwright/test';
import { PROFILE_DIR, launchDevice, makePoolFiles, seedPool, serveFixtures } from './fixture';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0].use.baseURL as string;
  rmSync(PROFILE_DIR, { recursive: true, force: true });
  const files = makePoolFiles();
  const { context, page } = await launchDevice(baseURL);
  try {
    await serveFixtures(context, files);
    await page.goto('/');
    await page.waitForSelector('.app', { timeout: 60_000 });
    await page.waitForFunction(() => !!(window as unknown as { __localWorker?: unknown }).__localWorker, undefined, { timeout: 30_000 });
    const seeded = (await seedPool(page, files)) as Array<{ abbreviation?: string; state?: string }>;
    const bad = seeded.filter((s) => s.state !== 'ok');
    if (bad.length) throw new Error(`on-device seeding: modules not usable: ${JSON.stringify(bad)}`);
  } finally {
    await context.close();
  }
}
