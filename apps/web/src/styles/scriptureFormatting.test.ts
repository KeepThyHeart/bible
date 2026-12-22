/** The classes core puts on scripture mean nothing without these rules: italics and red letters both live here. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe.each(['_bible-content.scss', '_verse-tooltip.scss', '_mobile-verse-popup.scss'])('%s', (file) => {
  const scss = readFileSync(join(__dirname, file), 'utf8');

  it('shows supplied words in italics', () => {
    expect(scss).toMatch(/^\s*\.supplied \{\s*font-style: italic;\s*\}/m);
  });

  it('shows the words of Christ in the red-letter colour', () => {
    expect(scss).toMatch(/^\s*\.christ-words \{\s*color: var\(--christ-words\);\s*\}/m);
  });
});
