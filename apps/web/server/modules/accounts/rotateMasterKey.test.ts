import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createAccounts } from './createAccounts';
import { runCli } from './rotateMasterKey';
import { MASTER_KEY_ENV } from './masterKey';

const OLD = Buffer.alloc(32, 3).toString('base64');
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'rotate-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: { [MASTER_KEY_ENV]: OLD } as NodeJS.ProcessEnv } };
}

describe('rotation CLI', () => {
  it('rotates offline, writes a 0600 key file with identity keys, and the server starts with it', async () => {
    const state = join(root, 'state');
    const settings = { publicUrl: 'http://localhost:3100', signupOpen: true, allowedOrigins: [], email: { kind: 'console' as const } };
    createAccounts({ settings, appStateDir: state, trustProxy: 1, env: { [MASTER_KEY_ENV]: OLD } }).close();

    const a = io();
    expect(await runCli(['keys-status', '--state-dir', state], a.io)).toBe(0);
    expect(JSON.parse(a.out.join('\n')).accounts).toBe(0);

    const outFile = join(root, 'new.key');
    const b = io();
    expect(await runCli(['rotate', '--state-dir', state, '--out-key-file', outFile, '--compromise'], b.io)).toBe(0);
    expect(statSync(outFile).mode & 0o777).toBe(0o600);
    const kf = JSON.parse(readFileSync(outFile, 'utf8'));
    expect(kf.identity.lookup).toBeTruthy();
    expect(kf.master).not.toBe(OLD);
    expect(b.out.join('\n')).not.toContain(kf.master);

    // Never overwrites, and refuses an out file inside the state dir.
    const c = io();
    expect(await runCli(['rotate', '--state-dir', state, '--out-key-file', outFile], c.io)).toBe(1);
    const d = io();
    expect(await runCli(['rotate', '--state-dir', state, '--out-key-file', join(state, 'plugin-data', 'sync', 'x.key')], d.io)).toBe(1);
    expect(existsSync(join(state, 'plugin-data', 'sync', 'x.key'))).toBe(false);
    // Anywhere inside the app data dir is refused (not only the sync dir), with the app-data wording.
    const d2 = io();
    expect(await runCli(['rotate', '--state-dir', state, '--out-key-file', join(state, 'backups', 'x.key')], d2.io)).toBe(1);
    expect(d2.err.join('\n')).toContain('app data directory');
    expect(existsSync(join(state, 'backups', 'x.key'))).toBe(false);

    // The server starts with the new file (no env).
    createAccounts({ settings: { ...settings, masterKeyFile: outFile }, appStateDir: state, trustProxy: 1, env: {} }).close();
  });
});
