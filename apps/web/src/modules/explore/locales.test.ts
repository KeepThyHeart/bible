import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '../../locales');
const read = (l: string, f: string) => JSON.parse(readFileSync(join(dir, l, f), 'utf8'));

describe('Explore app name', () => {
  for (const l of readdirSync(dir).filter((x) => { try { read(x, 'explore.json'); return true; } catch { return false; } })) {
    it(`${l}: the title bar and the home heading use one word`, () => {
      expect(read(l, 'ui.json').apps.explore.title).toBe(read(l, 'explore.json').explore.home.title);
    });
  }
});
