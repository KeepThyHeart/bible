/** Review 2 strings exist in every desktop locale (pseudo locales included) with the same parameters; counts are ICU plurals. */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { accountLabelKeys } from './labels';

const root = resolve(__dirname, '../../../../locales');
const load = (l: string) => JSON.parse(readFileSync(resolve(root, l, 'accounts.json'), 'utf8')) as Record<string, string>;
const params = (s: string) => [...new Set([...s.matchAll(/\{(\w+)(?:,|\})/g)].map((m) => m[1]))].sort();
const NEW_KEYS = [
  'signUp.recoverableNote', 'accountPanel.modeRecoverablePending', 'accountPanel.modeRecoveryPaused', 'accountPanel.pendingCount',
  'accountPanel.opaqueCount', 'accountPanel.tooLargeCount', 'accountPanel.localOnlyCount', 'mode.pendingVerify',
  'syncStatus.waitingVerify', 'itemHistory.current', 'recentlyDeleted.introDays',
].map((k) => `accounts.${k}`);

describe('review 2 desktop strings', () => {
  const en = load('en');
  const locales = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  it('exist in every locale with the same parameters', () => {
    for (const l of locales) {
      const c = load(l);
      for (const k of NEW_KEYS) {
        expect(c[k], `${l} ${k}`).toBeTruthy();
        expect(params(c[k]), `${l} ${k}`).toEqual(params(en[k]));
      }
    }
  });
  it('counts and the retention text are ICU plurals in English', () => {
    for (const k of NEW_KEYS.filter((x) => /Count$|introDays$/.test(x))) expect(en[k], k).toMatch(/\{count, plural,/);
  });
  it('every shared label has an English string', () => {
    for (const k of accountLabelKeys()) expect(en, k).toHaveProperty([k]);
  });
});
