import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AccountsConfigError } from './syncOptions';
import { loadMasterKey, MASTER_KEY_ENV } from './masterKey';

const KEY = Buffer.alloc(32, 7).toString('base64');
const ID = (n: number) => Buffer.alloc(32, n).toString('base64');
let root: string;
let stateDir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'masterkey-'));
  stateDir = join(root, 'data', 'plugin-data', 'sync');
  mkdirSync(stateDir, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('loadMasterKey', () => {
  it('reads the environment variable', () => {
    const k = loadMasterKey({ stateDir, env: { [MASTER_KEY_ENV]: KEY } });
    expect(k.source).toBe('env');
    expect(Buffer.from(k.master).toString('base64')).toBe(KEY);
    expect(k.identityKeys).toBeUndefined();
  });

  it('the environment wins over a file', () => {
    const f = join(root, 'k');
    writeFileSync(f, ID(1));
    expect(loadMasterKey({ stateDir, masterKeyFile: f, env: { [MASTER_KEY_ENV]: KEY } }).source).toBe('env');
  });

  it('reads a bare base64 file and a JSON file with identity keys', () => {
    const raw = join(root, 'raw.key');
    writeFileSync(raw, KEY + '\n');
    expect(loadMasterKey({ stateDir, masterKeyFile: raw, env: {} }).source).toBe('file');
    const json = join(root, 'full.json');
    writeFileSync(json, JSON.stringify({ master: KEY, identity: { lookup: ID(1), auth: ID(2), prelogin: ID(3) } }));
    const k = loadMasterKey({ stateDir, masterKeyFile: json, env: {} });
    expect(Buffer.from(k.identityKeys!.auth).toString('base64')).toBe(ID(2));
  });

  it('refuses when nothing is configured', () => {
    expect(() => loadMasterKey({ stateDir, env: {} })).toThrow(AccountsConfigError);
    expect(() => loadMasterKey({ stateDir, env: { [MASTER_KEY_ENV]: '  ' } })).toThrow(/no master key/);
  });

  it('refuses a wrong length or bad base64 without echoing the value', () => {
    const short = Buffer.alloc(16, 9).toString('base64');
    for (const bad of [short, '!!!not base64!!!']) {
      try {
        loadMasterKey({ stateDir, env: { [MASTER_KEY_ENV]: bad } });
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(AccountsConfigError);
        expect(String((e as Error).message)).not.toContain(bad);
      }
    }
    const f = join(root, 'short.key');
    writeFileSync(f, short);
    expect(() => loadMasterKey({ stateDir, masterKeyFile: f, env: {} })).toThrow(/32 bytes/);
    const j = join(root, 'bad.json');
    writeFileSync(j, JSON.stringify({ master: KEY, identity: { lookup: ID(1) } }));
    expect(() => loadMasterKey({ stateDir, masterKeyFile: j, env: {} })).toThrow(AccountsConfigError);
  });

  it('refuses a key file anywhere inside the app data dir, also through a symlink (review 1 #9)', () => {
    const appDir = join(root, 'data');
    const inside = join(stateDir, 'master.key');
    writeFileSync(inside, KEY);
    expect(() => loadMasterKey({ stateDir: appDir, masterKeyFile: inside, env: {} })).toThrow(/inside the app data directory/);
    const link = join(root, 'link.key');
    symlinkSync(inside, link);
    expect(() => loadMasterKey({ stateDir: appDir, masterKeyFile: link, env: {} })).toThrow(/inside the app data directory/);
    const sibling = join(root, 'data', 'plugin-data', 'sync-other.key');
    writeFileSync(sibling, KEY);
    expect(() => loadMasterKey({ stateDir: appDir, masterKeyFile: sibling, env: {} })).toThrow(/inside the app data directory/);
    const top = join(appDir, 'top.key');
    writeFileSync(top, KEY);
    expect(() => loadMasterKey({ stateDir: appDir, masterKeyFile: top, env: {} })).toThrow(/inside the app data directory/);
    const outside = join(root, 'outside.key');
    writeFileSync(outside, KEY);
    expect(loadMasterKey({ stateDir: appDir, masterKeyFile: outside, env: {} }).source).toBe('file');
  });

  it('an unreadable file is a config error that does not print the path', () => {
    try {
      loadMasterKey({ stateDir, masterKeyFile: join(root, 'secret-name-missing.key'), env: {} });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AccountsConfigError);
      expect((e as Error).message).not.toContain('secret-name-missing');
    }
  });
});
