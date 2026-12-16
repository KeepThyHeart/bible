import { describe, expect, it, vi } from 'vitest';
import { openPhoneUserDb } from './openPhoneUserDb';
import type { OpenedUserDb } from './openUserDb';

const db = (name: string) => ({ name }) as unknown as OpenedUserDb;
const hostCall = vi.fn();

describe('openPhoneUserDb', () => {
  it('uses the native database when the host API answers', async () => {
    const web = vi.fn();
    const out = await openPhoneUserDb(hostCall, { native: async () => db('native'), web });
    expect(out).toEqual(db('native'));
    expect(web).not.toHaveBeenCalled();
  });

  it('falls back to the web database only when the native host API does not exist (no Capacitor)', async () => {
    const err = Object.assign(new Error('Host API native.userdb.open is not available'), { code: 'host_api_unavailable' });
    const out = await openPhoneUserDb(hostCall, { native: async () => { throw err; }, web: async () => db('web') });
    expect(out).toEqual(db('web'));
  });

  it('surfaces a native plugin error instead of falling back (no split data)', async () => {
    const web = vi.fn();
    const err = Object.assign(new Error('keystore locked'), { code: 'host_error' });
    await expect(openPhoneUserDb(hostCall, { native: async () => { throw err; }, web })).rejects.toBe(err);
    await expect(openPhoneUserDb(hostCall, { native: async () => { throw new Error('boom'); }, web })).rejects.toThrow('boom');
    expect(web).not.toHaveBeenCalled();
  });
});
