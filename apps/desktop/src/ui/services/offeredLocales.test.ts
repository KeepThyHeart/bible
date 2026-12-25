/** The built-in languages offered: English, and Hindi as a preview. Promote another in its `meta.json`, then add it here. */
import { expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { LocaleMetadata } from './II18nService';
import { selectableLocales } from '../components/PreferencesDialog/GeneralSection';

const ROOT = path.resolve(__dirname, '../../../locales');
const OFFERED = ['en', 'hi'];

it('offers only these built-in languages in the pickers', () => {
  const infos = fs
    .readdirSync(ROOT)
    .filter((code) => fs.existsSync(path.join(ROOT, code, 'meta.json')))
    .map((code) => {
      const meta = JSON.parse(fs.readFileSync(path.join(ROOT, code, 'meta.json'), 'utf8')) as Record<string, string>;
      return { code, name: code, nativeName: code, status: meta['locale.status'], direction: 'ltr' } as LocaleMetadata;
    });
  expect(infos.length).toBeGreaterThan(OFFERED.length);
  expect(selectableLocales(infos, 'en').map((i) => i.code)).toEqual(OFFERED);
});
