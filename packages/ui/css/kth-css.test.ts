// K3: structural tests for the KTH CSS framework (0062). Staleness of the generated files is also
// enforced by `pnpm run check:kth-css` (in test:scripts); the checks here explain *why* something is wrong.
import { createRequire } from 'module';
import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

const ROOT = resolve(__dirname, '../../..');
const CSS_DIR = __dirname;
const require_ = createRequire(import.meta.url);
const gen = require_(join(ROOT, 'scripts/generate-kth-css.js')) as {
  KTH_MAP: Record<string, { web: string | null; desktop: string | null }>;
  DARK_DEFAULTS: Record<string, string>;
  CONTRACT_CONSTANTS: string[];
  WEB_RUNTIME_VARS: string[];
  render: (palette: unknown) => Record<string, string>;
  validate: (palette: unknown, contractCss: string, themesCss: string) => string[];
};

const read = (p: string) => readFileSync(p, 'utf8');
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const palette = JSON.parse(read(join(ROOT, 'admin/brand/theme-palettes.json')));
const contractCss = read(join(CSS_DIR, 'kth-contract.css'));
const themesCss = read(join(ROOT, 'apps/desktop/src/ui/styles/themes.css'));
const controlsCss = read(join(ROOT, 'apps/desktop/src/ui/styles/controls.css'));

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? cssFiles(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : [],
  );
}

/** Flat rule list. Ignores @-rules with blocks (none are used in these files). */
function parseRules(css: string): Array<{ selector: string; decls: Record<string, string> }> {
  const rules: Array<{ selector: string; decls: Record<string, string> }> = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  const clean = stripComments(css).replace(/@import[^;]*;/g, '');
  while ((m = re.exec(clean))) {
    const decls: Record<string, string> = {};
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim().replace(/\s+/g, ' ');
    }
    rules.push({ selector: m[1].trim().replace(/\s+/g, ' '), decls });
  }
  return rules;
}

/** Split a selector list on top-level commas. */
function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

describe('KTH CSS tokens', () => {
  const declared = new Set([...contractCss.matchAll(/(--kth-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));

  it('every var(--kth-*) used anywhere in css/ is declared in the contract', () => {
    const undeclared: string[] = [];
    for (const file of cssFiles(CSS_DIR)) {
      for (const m of stripComments(read(file)).matchAll(/var\(\s*(--kth-[a-z0-9-]+)/g)) {
        if (!declared.has(m[1])) undeclared.push(`${file.replace(CSS_DIR, '')}: ${m[1]}`);
      }
    }
    expect(undeclared).toEqual([]);
  });

  it('declares --kth-mark-1..8-rgb as RGB triplets, each with a dark default, mapped from --theme-mark-N-rgb on desktop', () => {
    for (let n = 1; n <= 8; n++) {
      const token = `--kth-mark-${n}-rgb`;
      expect(contractCss.match(new RegExp(`${token}:\\s*(\\d+ \\d+ \\d+);`)), `${token} triplet`).not.toBeNull();
      expect(gen.DARK_DEFAULTS[token], `${token} dark`).toMatch(/^\d+ \d+ \d+$/);
      expect(gen.KTH_MAP[token]).toEqual({ web: null, desktop: `var(--theme-mark-${n}-rgb)` });
    }
  });

  it('KTH_MAP keys plus CONTRACT_CONSTANTS equal the contract set', () => {
    expect([...Object.keys(gen.KTH_MAP), ...gen.CONTRACT_CONSTANTS].sort()).toEqual([...declared].sort());
  });

  it('the generator accepts the current inputs', () => {
    expect(gen.validate(palette, contractCss, themesCss)).toEqual([]);
  });

  it('each generated map declares or explicitly omits every mapped token', () => {
    for (const app of ['desktop', 'web'] as const) {
      const css = read(join(CSS_DIR, 'generated', `map-${app}.css`));
      const omittedLine = css.match(/Not mapped here; contract default applies: ([^*]*)\*\//)?.[1] ?? '';
      const omitted = new Set(omittedLine.split(',').map((s) => s.trim()).filter(Boolean));
      for (const [token, entry] of Object.entries(gen.KTH_MAP)) {
        const isDeclared = new RegExp(`^\\s*${token}:`, 'm').test(css);
        if (entry[app]) expect(isDeclared, `${app} declares ${token}`).toBe(true);
        else expect(omitted.has(token), `${app} omits ${token}`).toBe(true);
      }
    }
  });

  it('desktop targets exist in themes.css and web targets are palette tokens', () => {
    const themeVars = new Set([...themesCss.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1]));
    const webTokens = new Set<string>(gen.WEB_RUNTIME_VARS);
    for (const t of Object.values<{ colors: Record<string, unknown> }>(palette.themes)) {
      for (const k of Object.keys(t.colors)) webTokens.add(`--${k}`);
    }
    for (const [token, entry] of Object.entries(gen.KTH_MAP)) {
      for (const ref of [...(entry.desktop ?? '').matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)]) {
        expect(themeVars.has(ref[1]), `${token}: ${ref[1]} in themes.css`).toBe(true);
      }
      for (const ref of [...(entry.web ?? '').matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)]) {
        expect(webTokens.has(ref[1]), `${token}: ${ref[1]} is a web token`).toBe(true);
      }
    }
  });

  it('generated files match the generator output', () => {
    for (const [file, content] of Object.entries(gen.render(palette))) {
      // Ignore line endings: a Windows checkout (core.autocrlf) has CRLF.
      expect(read(file).replace(/\r\n/g, '\n'), file).toBe(content);
    }
  });

  it('scheme dark defaults target only mapped-null or constant tokens (nothing an app maps)', () => {
    for (const token of Object.keys(gen.DARK_DEFAULTS)) {
      const entry = gen.KTH_MAP[token];
      if (!entry) continue; // constant (e.g. --kth-color-scheme)
      // A token mapped in an app is overridden there by :root; the dark default only serves unmapped apps.
      expect(entry.web === null || entry.desktop === null, `${token} is unmapped in at least one app`).toBe(true);
    }
  });
});

const NAMED_COLORS = (
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
  'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
  'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
  'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue ' +
  'firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew ' +
  'hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
  'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
  'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue ' +
  'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
  'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
  'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
  'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
  'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
  'whitesmoke yellow yellowgreen'
).split(' ');

describe('kth-classes.css rules', () => {
  const rules = parseRules(read(join(CSS_DIR, 'kth-classes.css')));

  it('parses a non-trivial number of rules', () => {
    expect(rules.length).toBeGreaterThan(40);
  });

  it('contains no colour literals (only var(--kth-*), transparent, currentColor, inherit)', () => {
    const offenders: string[] = [];
    for (const { selector, decls } of rules) {
      for (const [prop, value] of Object.entries(decls)) {
        // Blank out var() names first so e.g. `--kth-border` is not read as a colour name.
        const v = value.replace(/var\(\s*--[a-zA-Z0-9_-]+/g, 'var(');
        if (/#[0-9a-fA-F]{3,8}\b/.test(v)) offenders.push(`${selector} { ${prop}: ${value} } (hex)`);
        if (/\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/i.test(v)) offenders.push(`${selector} { ${prop}: ${value} } (function)`);
        for (const word of v.toLowerCase().match(/[a-z]+/g) ?? []) {
          if (NAMED_COLORS.includes(word)) offenders.push(`${selector} { ${prop}: ${value} } (named: ${word})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every selector has exactly one class, and it is a kth- class', () => {
    const offenders: string[] = [];
    for (const { selector } of rules) {
      for (const sel of splitSelectors(selector)) {
        const classes = sel.replace(/\[[^\]]*\]/g, '').match(/\.[A-Za-z_-][\w-]*/g) ?? [];
        if (classes.length !== 1 || !classes[0].startsWith('.kth-')) offenders.push(sel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('uses logical properties only (no physical width/height/margin-left/... )', () => {
    const physical = /^(width|height|min-width|min-height|max-width|max-height|margin-(left|right|top|bottom)|padding-(left|right|top|bottom)|border-(left|right|top|bottom)(-\w+)?|left|right|top|bottom)$/;
    const offenders: string[] = [];
    for (const { selector, decls } of rules) {
      for (const prop of Object.keys(decls)) if (physical.test(prop)) offenders.push(`${selector} { ${prop} }`);
    }
    expect(offenders).toEqual([]);
  });
});

describe('.kth-toolbar* parity with desktop controls.css (.control-toolbar*)', () => {
  // controls.css stays frozen on --theme-* for extension panels; kth-toolbar must not drift from it.
  const desktopToKth = new Map<string, string>();
  for (const [token, entry] of Object.entries(gen.KTH_MAP)) {
    const m = entry.desktop?.match(/^var\((--theme-[a-z-]+)\)$/);
    if (m) desktopToKth.set(m[1], token);
  }
  const logical: Record<string, string> = {
    'min-width': 'min-inline-size',
    width: 'inline-size',
    height: 'block-size',
    'border-bottom': 'border-block-end',
  };
  const normalizeControl = (decls: Record<string, string>) => {
    const out: Record<string, string> = {};
    for (const [prop, value] of Object.entries(decls)) {
      out[logical[prop] ?? prop] = value.replace(/var\((--theme-[a-z-]+)\)/g, (_, name: string) => {
        const kth = desktopToKth.get(name);
        if (!kth) throw new Error(`${name} has no --kth-* counterpart in KTH_MAP`);
        return `var(${kth})`;
      });
    }
    return out;
  };
  const normalizeKth = (decls: Record<string, string>) => {
    const out: Record<string, string> = {};
    // The divider knob is the one intentional difference; fold its default back to the literal.
    for (const [prop, value] of Object.entries(decls)) out[prop] = value.replace('var(--_kth-divider-width, 1px)', '1px');
    return out;
  };
  const toKthSelector = (sel: string) =>
    sel
      .replace(/^\.control-toolbar-button/, '.kth-toolbar__button')
      .replace(/^\.control-toolbar__group/, '.kth-toolbar__group')
      .replace(/^\.control-toolbar(?![\w-])/, '.kth-toolbar')
      .replace(/^\.control-icon$/, '.kth-toolbar__icon')
      .replace(/:hover:not\(:disabled\)$/, ':where(:hover:not(:disabled))')
      .replace(/:disabled$/, ':where(:disabled)');

  const controlRules = parseRules(controlsCss).filter((r) => /^\.control-(toolbar|icon)/.test(r.selector));
  const kthRules = new Map(parseRules(read(join(CSS_DIR, 'kth-classes.css'))).map((r) => [r.selector, r.decls]));

  it('finds the control-toolbar rules', () => {
    expect(controlRules.length).toBeGreaterThanOrEqual(8);
  });

  for (const rule of controlRules) {
    // The two-class `--divider-strong.--divider-end` compounds are replaced by the private knob (tested below).
    if ((rule.selector.match(/\.control-/g) ?? []).length > 1) continue;
    it(`${rule.selector} matches its .kth-* counterpart`, () => {
      const target = toKthSelector(rule.selector);
      const kthDecls = kthRules.get(target);
      expect(kthDecls, `no rule ${target}`).toBeDefined();
      expect(normalizeKth(kthDecls!)).toEqual(normalizeControl(rule.decls));
    });
  }

  it('models the strong divider through the --_kth-divider-width knob', () => {
    expect(kthRules.get('.kth-toolbar__button--divider-strong')).toEqual({ '--_kth-divider-width': '2px' });
    const strong = controlRules.filter((r) => r.selector.includes('--divider-strong'));
    expect(strong.every((r) => Object.values(r.decls).every((v) => v === '2px'))).toBe(true);
  });
});

describe('component class coverage', () => {
  // Every kth-* class a shared component renders must have a rule, or the component silently loses its styling.
  // Structural hooks: rendered for app CSS and e2e selectors, deliberately without rules of their own.
  const HOOKS = ['kth-picker__books', 'kth-picker__chapters', 'kth-picker__verses'];
  const defined = new Set<string>(HOOKS);
  for (const file of ['kth-classes.css', 'kth-rtl.css']) {
    for (const { selector } of parseRules(read(join(CSS_DIR, file)))) {
      for (const m of selector.matchAll(/\.(kth-[\w-]+)/g)) defined.add(m[1]);
    }
  }
  const componentsDir = join(CSS_DIR, '..', 'src', 'components');
  const sources = readdirSync(componentsDir).filter((f) => /\.tsx$/.test(f) && !/\.test\./.test(f));

  it('finds the shared component sources', () => {
    expect(sources).toContain('BookChapterPicker.tsx');
  });

  for (const file of sources) {
    it(`${file} only uses kth- classes that kth-classes.css defines`, () => {
      const used = new Set<string>();
      for (const m of read(join(componentsDir, file)).matchAll(/['"`]([^'"`\n]*\bkth-[\w-]+[^'"`\n]*)['"`]/g)) {
        for (const cls of m[1].split(/\s+/)) if (cls.startsWith('kth-')) used.add(cls);
      }
      expect([...used].filter((c) => !defined.has(c))).toEqual([]);
    });
  }

  it('the picker cell modifiers used by the component are all present', () => {
    for (const cls of ['kth-picker__cell--book', 'kth-picker__cell--chapter', 'kth-picker__cell--compact', 'kth-picker__cell--active', 'kth-picker__cell--current', 'kth-picker__grid--compact']) {
      expect(defined.has(cls), cls).toBe(true);
    }
  });
});

describe('kth-rtl.css (task 0076)', () => {
  const css = stripComments(read(join(CSS_DIR, 'kth-rtl.css')));
  it('is imported by kth.css', () => {
    expect(read(join(CSS_DIR, 'kth.css'))).toMatch(/@import '\.\/kth-rtl\.css';/);
  });
  it('defines the mirror, isolate and per-script font primitives', () => {
    expect(css).toMatch(/\[dir='rtl'\] \.kth-rtl-mirror/);
    expect(css).toMatch(/\.kth-bidi-isolate,\s*\.kth-bdi\s*\{\s*unicode-bidi: isolate;/);
    for (const lang of ['ar', 'fa', 'he']) expect(css).toContain(`:lang(${lang})`);
  });
  it('uses no physical properties', () => {
    const physical = /^(margin|padding|border)-(left|right)|^(left|right)$/;
    const offenders = parseRules(css).flatMap(({ selector, decls }) =>
      Object.keys(decls).filter((p) => physical.test(p)).map((p) => `${selector} { ${p} }`));
    expect(offenders).toEqual([]);
  });
});

describe('kth-cjk.css (task 0244)', () => {
  const css = stripComments(read(join(CSS_DIR, 'kth-cjk.css')));
  const decls = (sel: string) => Object.assign({}, ...parseRules(css).filter((r) => r.selector === sel).map((r) => r.decls));
  it('is imported by kth.css', () => {
    expect(read(join(CSS_DIR, 'kth.css'))).toMatch(/@import '\.\/kth-cjk\.css';/);
  });
  it('holds the exact zh-Hans system stacks, in order', () => {
    const root = decls(':root');
    expect(root['--hans-font-sans']).toBe('"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC"');
    expect(root['--hans-font-serif']).toBe('"Songti SC", SimSun, "Noto Serif CJK SC", "Source Han Serif SC"');
  });
  it('targets zh-Hans only (not bare zh, ja or zh-Hant) and bundles no font', () => {
    const selectors = parseRules(css).map((r) => r.selector).join('\n');
    expect(selectors).toContain(':lang(zh-Hans)');
    expect(selectors).not.toMatch(/:lang\((zh|ja|zh-Hant)\)/);
    expect(css).not.toContain('@font-face');
  });
  it('puts the UI sans stack after the reader\'s own UI font and the serif stack on module text', () => {
    expect(decls(':root:lang(zh-Hans) body')['font-family']).toMatch(/^var\(--ui-font-family,.*\), var\(--hans-font-sans\)/);
    expect(decls('[data-content-dir][lang]:lang(zh-Hans),\n.kth-content[lang]:lang(zh-Hans)')['font-family'] ?? decls('[data-content-dir][lang]:lang(zh-Hans), .kth-content[lang]:lang(zh-Hans)')['font-family']).toMatch(/^var\(--hans-font-serif\)/);
  });
  it('requires the container to carry its own lang (an inherited zh-Hans UI lang must not match English module text)', () => {
    const selectors = parseRules(css).map((r) => r.selector).join('\n');
    expect(selectors).not.toMatch(/(^|[\s,])\[data-content-dir\]:lang\(zh-Hans\)/);
    expect(selectors).not.toMatch(/(^|[\s,])\.kth-content:lang\(zh-Hans\)/);
    expect(selectors).toContain('[data-content-dir][lang]:lang(zh-Hans)');
    expect(selectors).toContain('.kth-content[lang]:lang(zh-Hans)');
  });
});

describe('app rail badge (task 0080)', () => {
  const css = stripComments(read(join(CSS_DIR, 'kth-classes.css')));
  const rules = parseRules(css);
  const decls = (sel: string) => Object.assign({}, ...rules.filter((r) => r.selector === sel).map((r) => r.decls));

  it('pins the rail badge to the top inline-end corner, logically, with a ring', () => {
    const d = decls('.kth-app-rail__badge');
    expect(d['inset-block-start']).toBe('0');
    expect(d['inset-inline-end']).toBe('0');
    expect(d['box-shadow']).toContain('var(--kth-bg');
  });
  it('keeps count/text badges small and width-capped so they do not cover the icon', () => {
    const d = decls('.kth-app-badge--count, .kth-app-badge--text');
    expect(d['font-size']).toBe('0.6rem');
    expect(d['max-inline-size']).toBeDefined();
    expect(d['overflow']).toBe('hidden');
  });
});
