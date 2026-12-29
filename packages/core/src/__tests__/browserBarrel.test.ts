/**
 * Guards `@bible/core/browser`.
 *
 * The browser barrel only earns its keep if it stays free of platform
 * dependencies - a single `import 'fs'` reaching it transitively would break
 * the web client's bundle at build time, far from the edit that caused it.
 * This walks the real import graph from `browser.ts` and asserts that every
 * reachable module is pure.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { dirname, resolve } from 'path';

const BARREL = resolve(__dirname, '../browser.ts');

/** Bare specifiers that must never appear in the browser barrel's graph. */
const FORBIDDEN = [
  'fs', 'node:fs', 'fs/promises', 'node:fs/promises',
  'path', 'node:path',
  'os', 'node:os',
  'crypto', 'node:crypto',
  'child_process', 'node:child_process',
  'better-sqlite3', 'better-sqlite3-multiple-ciphers',
  'electron', 'electron-log',
];

/** Collect every relative import specifier in a source file. */
function importsOf(src: string): string[] {
  const specs: string[] = [];
  const patterns = [
    /(?:^|\n)\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]/g,
    /(?:^|\n)\s*export\s[^'"]*?from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) specs.push(m[1]);
  }
  return specs;
}

function resolveModule(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null; // bare specifier - checked separately
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [`${base}.ts`, `${base}/index.ts`, `${base}.tsx`]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Walk the graph from the barrel, returning every reachable file. */
function walk(entry: string): { files: Set<string>; bare: Map<string, string[]> } {
  const files = new Set<string>();
  const bare = new Map<string, string[]>();
  const queue = [entry];

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);

    const src = readFileSync(file, 'utf8');
    for (const spec of importsOf(src)) {
      if (spec.startsWith('.')) {
        const target = resolveModule(file, spec);
        if (target && !files.has(target)) queue.push(target);
      } else {
        if (!bare.has(spec)) bare.set(spec, []);
        bare.get(spec)!.push(file);
      }
    }
  }
  return { files, bare };
}

// The walk reads ~300 source files synchronously; do it once, not once per test.
let cached: ReturnType<typeof walk> | undefined;
const graph = () => (cached ??= walk(BARREL));

// The first import of the barrel transforms its whole graph, which is slow when the machine is busy.
describe('@bible/core/browser barrel', { timeout: 60_000 }, () => {
  it('exists', () => {
    expect(existsSync(BARREL)).toBe(true);
  });

  it('reaches no platform-specific module', () => {
    const { bare } = graph();
    const violations: string[] = [];

    for (const [spec, importers] of bare) {
      const bareRoot = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
      if (FORBIDDEN.includes(spec) || FORBIDDEN.includes(bareRoot)) {
        violations.push(`"${spec}" imported by:\n    ${importers.join('\n    ')}`);
      }
    }

    expect(
      violations,
      `The browser barrel must stay bundleable for the web client.\n` +
        `Forbidden imports reachable from browser.ts:\n  ${violations.join('\n  ')}`,
    ).toEqual([]);
  });

  it('reaches no bare runtime dependency at all', () => {
    // Stronger than the forbidden-list check: the pure subset should import
    // nothing external whatsoever, so a new dependency has to be considered
    // deliberately rather than slipping in.
    const { bare } = graph();
    // The allow-list is the deliberate part: each entry is a browser-safe
    // library that the Crypto and Backup modules need (Argon2id in WebAssembly;
    // a pure-JS ZIP codec). Anything else fails.
    // fzstd: pure-JS zstd decoder for the phone (FzstdCodec, task 0279 B1).
    const ALLOWED_EXTERNAL = ['hash-wasm', 'fflate', 'fzstd', '@zxcvbn-ts/core', '@zxcvbn-ts/language-common'];
    const external = [...bare.keys()].filter(s => !s.startsWith('.') && !ALLOWED_EXTERNAL.includes(s));
    expect(external, `Unexpected external imports: ${external.join(', ')}`).toEqual([]);
  });

  it('pulls in a bounded set of files', () => {
    // A sanity bound: if this barrel suddenly reaches most of core, someone has
    // exported something that drags the Data layer in behind it. Raised from 25
    // when the passage-format engine (a dozen files) moved in from the desktop
    // renderer; core has ~400 source files, so this is still a bound, not a
    // rubber stamp. Raised again for the Crypto and Backup modules, then for the
    // Settings registry and the web UserData store, the audio contracts, then
    // for the pure Timeline engine (calendar, layout, scale, store), then for
    // the genealogy explorer (task 0067), then for the keyword-mark set store,
    // then for the asset store (task 0090), then for the extension API
    // declarations (task 0086: `Permissions.ts`, reached here by `import type`
    // only, now derives from small pure-data declaration files; the walker
    // counts type-only edges too).
    const { files } = graph();
    expect(files.size).toBeGreaterThan(1);
    // Raised by 10: similar passages 0070. Raised by 10 again: offline packs 0075, then quiz 0074,
    // then reading plans 0073. Raised by 25: speech and recitation 0071. Raised by 15: word study.
    // Raised by 30: the extension API declaration files (task 0086). Raised by 10: the `apps`
    // namespace declaration (task 0080).
    // Raised by 15: feature module contribution points and views (task 0113).
    // Raised by 40: accounts and sync, user schema and repositories (task 0150). Raised by 25 when that
    // met main's 1.0 additions (online meaning search 0190 and the rest; task 0206).
    // Raised by 10: language wave 1 (Synodal display numbering, UI-language default Bible,
    // English-only Ideas heuristic; task 0244).
    // Raised by 5: shared paragraph breaks (`Services/Paragraphs`, 3 files).
    // Raised by 50: the shared service API files (`Services/Api`, 4 files) and the type-only edges
    // they take into the repository, factory and VerseOfTheDay modules, plus the generated SQL
    // modules and the pure-JS codec files (task 0279). The graph reached 429 files then.
    // Raised by 70 (B1): all Services/Api groups, registry and their type edges (the graph reached ~495 files).
    // Raised by 15: Quiz Practice (task 0284: `Quiz/Practice`, 12 files, plus the `Exercises` rng it uses).
    // Raised by 50: Explore (task 0288: `Explore/**` steps, makers and progress, plus its repository and types).
    expect(files.size).toBeLessThan(575);
  });

  it('exports the highlight palette helpers the shared UI needs', async () => {
    const barrel = await import('../browser');
    expect(barrel.HIGHLIGHT_COLOR_NAMES).toHaveLength(10);
    expect(barrel.HIGHLIGHT_COLOR_HEX.yellow).toBe('#FFF3A3');
    expect(barrel.markupColorName('#FFF3A3')).toBe('yellow');
    expect(barrel.normalizeMarkupColor('green')).toBe('#B7E4C7');
    expect(barrel.isHexColor('#B7E4C7')).toBe(true);
  });
});
