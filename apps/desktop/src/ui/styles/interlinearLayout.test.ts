import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');
const highlightsCss = read('highlights.css');
const themesCss = read('themes.css');
const globalsCss = read('globals.css');
const displaySource = readFileSync(join(__dirname, '../components/study/InterlinearDisplay.tsx'), 'utf8');

/** The declaration block of the first rule whose selector list is exactly `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  if (!match) throw new Error(`no rule for ${selector}`);
  return match[1];
}

describe('Study interlinear layout settings', () => {
  it('sizes the stacked interlinear from the pane\'s Bible font size, so it zooms with it', () => {
    const vars = rule(highlightsCss, '.interlinear-stacked,\n.interlinear-inline');
    expect(vars).toContain('--pane-font-size-bible');
    expect(vars).toContain('--global-font-scale');

    const stacked = rule(highlightsCss, '.interlinear-stacked');
    expect(stacked).toMatch(/font-size:\s*calc\(var\(--interlinear-fs\)/);
  });

  it('packs columns tightly: a small gap between words and between lines', () => {
    const stacked = rule(highlightsCss, '.interlinear-stacked');
    const em = (prop: string) => Number(new RegExp(`${prop}:\\s*([\\d.]+)em`).exec(stacked)?.[1]);
    expect(em('column-gap')).toBeLessThanOrEqual(0.8);
    expect(em('row-gap')).toBeLessThanOrEqual(0.6);
  });

  it('does not size the stacked layout with fixed utilities that ignore zoom', () => {
    const stackedLayout = displaySource.slice(
      displaySource.indexOf('const StackedLayout'),
      displaySource.indexOf('const InlineLayout'),
    );
    expect(stackedLayout).not.toMatch(/\btext-(xs|sm|base|lg)\b/);
    // No wide fixed gaps either: spacing lives in CSS, in em.
    expect(stackedLayout).not.toMatch(/\bgap-(x|y)-(?:[2-9]|\d{2})\b/);
  });

  it('colours the original word with a theme token that has light and dark values', () => {
    expect(rule(highlightsCss, '.interlinear-original')).toContain('var(--theme-interlinear-original)');
    expect(rule(themesCss, ':root')).toBeTruthy();
    expect(themesCss).toMatch(/:root\s*\{\s*--theme-interlinear-original:\s*#[0-9A-Fa-f]{6}/);
    expect(themesCss).toMatch(
      /\[data-theme="dark"\][^{]*\{\s*--theme-interlinear-original:\s*#[0-9A-Fa-f]{6}/,
    );
  });

  it('renders Hebrew in a face with pointing and right-to-left', () => {
    const hebrew = rule(globalsCss, '.font-hebrew');
    expect(hebrew).toContain('SBL Hebrew');
    expect(hebrew).toContain('direction: rtl');
  });
});
