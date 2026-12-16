/**
 * Desktop guard (task 0236). The spec is absolute: the desktop app must never
 * send usage data. Usage stats are a web-only module (client and server), gated by
 * the `usageStats` feature flag. This test fails if any desktop or shared package
 * source mentions the beacon API, the endpoint, the module, its flag or its opt-out
 * key, so a future change cannot quietly wire usage reporting into the desktop build.
 *
 * Allowed: the flag declaration itself in packages/core/src/Settings/FeatureFlags.ts
 * (that file lists every flag, including web-only ones), and tests that assert the
 * flag list. When a desktop build exists (apps/desktop/out), its JavaScript is scanned
 * for the beacon API and the endpoint too.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repo = path.resolve(__dirname, '../../../..');
const SKIP = new Set(['node_modules', 'dist', 'out', 'build', '.git']);
const SRC_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json)$/;
const FORBIDDEN = ['sendBeacon', '/api/usage', 'usage-stats', 'usageStats', 'kth.usage'];
const FLAG_DECLARATION = path.join('packages', 'core', 'src', 'Settings', 'FeatureFlags.ts');
const TEST_FILE = /(\.test\.|\.spec\.|__tests__)/;

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (SRC_EXT.test(name)) out.push(p);
  }
  return out;
}

function roots(): string[] {
  const r = [path.join(repo, 'apps/desktop/src'), path.join(repo, 'apps/desktop/electron')];
  const pkgs = path.join(repo, 'packages');
  if (existsSync(pkgs)) {
    for (const n of readdirSync(pkgs)) r.push(path.join(pkgs, n, 'src'));
  }
  return r;
}

describe('desktop never sends usage data', () => {
  it('no desktop or shared package source mentions the usage beacon, module or flag', () => {
    const files = roots().flatMap((r) => walk(r));
    expect(files.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const f of files) {
      const rel = path.relative(repo, f);
      if (rel === FLAG_DECLARATION) {
        // Only the flag name may appear here, never the beacon, endpoint or module.
        const text = readFileSync(f, 'utf8');
        for (const word of FORBIDDEN.filter((w) => w !== 'usageStats')) {
          if (text.includes(word)) hits.push(`${rel}: ${word}`);
        }
        continue;
      }
      if (TEST_FILE.test(rel)) {
        // Tests asserting the flag list may name the flag, nothing else.
        const text = readFileSync(f, 'utf8');
        for (const word of FORBIDDEN.filter((w) => w !== 'usageStats')) {
          if (text.includes(word)) hits.push(`${rel}: ${word}`);
        }
        continue;
      }
      const text = readFileSync(f, 'utf8');
      for (const word of FORBIDDEN) if (text.includes(word)) hits.push(`${rel}: ${word}`);
    }
    expect(hits).toEqual([]);
  });

  it('a built desktop bundle has no beacon API or usage endpoint', (ctx) => {
    const out = path.join(repo, 'apps/desktop/out');
    if (!existsSync(out)) {
      // Note: nothing to scan until the desktop app is built (apps/desktop/out).
      ctx.skip();
      return;
    }
    const hits: string[] = [];
    const scan = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules') continue;
        const p = path.join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) scan(p);
        else if (/\.(js|mjs|cjs)$/.test(name) && st.size < 20_000_000) {
          const text = readFileSync(p, 'utf8');
          for (const w of ['sendBeacon', '/api/usage']) if (text.includes(w)) hits.push(`${path.relative(out, p)}: ${w}`);
        }
      }
    };
    scan(out);
    expect(hits).toEqual([]);
  });
});
