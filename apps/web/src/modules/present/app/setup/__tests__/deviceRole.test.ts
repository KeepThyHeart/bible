import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDeviceRole, DEVICE_ROLE_KEY, deviceRoleStore, getDeviceRole, setDeviceRole } from '../deviceRole';

beforeEach(() => { localStorage.clear(); deviceRoleStore.clear(); });

describe('deviceRole', () => {
  it('starts empty, remembers a role and clears it', () => {
    expect(getDeviceRole()).toBeNull();
    setDeviceRole('viewer');
    expect(getDeviceRole()).toBe('viewer');
    expect(localStorage.getItem(DEVICE_ROLE_KEY)).toBe('viewer');
    clearDeviceRole();
    expect(getDeviceRole()).toBeNull();
    expect(localStorage.getItem(DEVICE_ROLE_KEY)).toBeNull();
  });

  it('notifies subscribers', () => {
    const fn = vi.fn();
    const off = deviceRoleStore.subscribe(fn);
    setDeviceRole('controller');
    clearDeviceRole();
    expect(fn).toHaveBeenCalledTimes(2);
    off();
  });
});
