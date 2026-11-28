import { describe, it, expect } from 'vitest';
import type { AccountsSettings } from '../../SiteConfig';
import { AccountsConfigError, buildEmailSender, buildSyncOptions, consoleMailAllowed, maxRecordBytesFor } from './syncOptions';

const SETTINGS: AccountsSettings = {
  publicUrl: 'https://bible.example.org',
  signupOpen: true,
  allowedOrigins: [],
  email: { kind: 'smtp', host: 'mail.example.org', from: 'Bible <noreply@example.org>' },
};
const parts = { sql: {} as never, masterKey: new Uint8Array(32), email: { send: async () => {} } };

describe('accounts.maxRecordKB', () => {
  it('maps KiB of content to the server blob limit', () => {
    expect(maxRecordBytesFor(1024)).toBe(1024 * 1024 + 64);
    expect(maxRecordBytesFor(64)).toBe(64 * 1024 + 64);
    expect(maxRecordBytesFor(16384)).toBe(16 * 1024 * 1024 + 64);
  });

  it('is passed to the sync server only when set', () => {
    expect(buildSyncOptions(SETTINGS, parts).options.maxRecordBytes).toBeUndefined();
    expect(buildSyncOptions({ ...SETTINGS, maxRecordKB: 2048 }, parts).options.maxRecordBytes).toBe(2048 * 1024 + 64);
  });

  it('rejects values outside 64..16384 or non-integers with a config error', () => {
    for (const bad of [0, 63, 16385, 1.5, -1, Number.NaN]) {
      expect(() => buildSyncOptions({ ...SETTINGS, maxRecordKB: bad }, parts), String(bad)).toThrow(AccountsConfigError);
    }
  });
});

describe('new accounts settings (0235)', () => {
  it('defaults: recoverable and username-only on, no history override', () => {
    const o = buildSyncOptions(SETTINGS, parts).options;
    expect(o.recoverable).toBe(true);
    expect(o.allowUsernameOnly).toBe(true);
    expect(o.history).toBeUndefined();
    expect(o.masterKey).toBeDefined();
  });

  it('maps recoverable, allowUsernameOnly, historyDays and historyMB (MiB to bytes)', () => {
    const o = buildSyncOptions({ ...SETTINGS, recoverable: false, allowUsernameOnly: false, historyDays: 0, historyMB: 10 }, parts).options;
    expect(o.recoverable).toBe(false);
    expect(o.allowUsernameOnly).toBe(false);
    expect(o.history).toEqual({ days: 0, bytes: 10 * 1024 * 1024 });
    expect(buildSyncOptions({ ...SETTINGS, historyDays: 7 }, parts).options.history).toEqual({ days: 7 });
  });

  it('rejects bad history values with a config error', () => {
    for (const d of [-1, 1.5, Number.NaN]) expect(() => buildSyncOptions({ ...SETTINGS, historyDays: d }, parts)).toThrow(AccountsConfigError);
    for (const m of [0, -2, Number.NaN]) expect(() => buildSyncOptions({ ...SETTINGS, historyMB: m }, parts)).toThrow(AccountsConfigError);
  });

  it('passes identity keys through', () => {
    const identityKeys = { lookup: new Uint8Array(32), auth: new Uint8Array(32), prelogin: new Uint8Array(32) };
    expect(buildSyncOptions(SETTINGS, { ...parts, identityKeys }).options.identityKeys).toBe(identityKeys);
  });
});

describe('console mail opt-in (D16)', () => {
  const f = { console: () => ({ send: async () => {} }), smtp: () => ({ send: async () => {} }) };
  it('is refused for a public host unless opted in', () => {
    const pub = new URL('https://bible.example.org');
    expect(consoleMailAllowed(pub)).toBe(false);
    expect(consoleMailAllowed(pub, true)).toBe(true);
    expect(() => buildEmailSender({ kind: 'console' }, f, consoleMailAllowed(pub))).toThrow(AccountsConfigError);
    expect(() => buildEmailSender({ kind: 'console' }, f, consoleMailAllowed(pub, true))).not.toThrow();
  });
});
