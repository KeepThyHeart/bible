/** The classes core puts on scripture mean nothing without these rules: italics and red letters both live here. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, 'globals.css'), 'utf8');

describe('scripture formatting rules', () => {
  it('shows supplied words in italics, in any container', () => {
    expect(css).toMatch(/^\s*\.supplied,[^{}]*\{\s*@apply italic;\s*\}/m);
  });

  it('shows the words of Christ in the red-letter colour', () => {
    expect(css).toMatch(/^\s*\.christ-words \{\s*color: var\(--theme-christ\);\s*\}/m);
  });
});
