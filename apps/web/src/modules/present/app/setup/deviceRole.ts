import { Store } from '../../../../stores/Store';

/**
 * What this device is for: the controller (a laptop or phone that drives the
 * presentation) or a viewer (the projector or display). Chosen once on the
 * Presenter page and remembered per device, so a screen computer keeps opening
 * as a screen. Never forced: an app that can only redirect cannot be reached.
 */
export type DeviceRole = 'controller' | 'viewer';

export const DEVICE_ROLE_KEY = 'present-device-role';

function read(): DeviceRole | null {
  try {
    const value = localStorage.getItem(DEVICE_ROLE_KEY);
    return value === 'controller' || value === 'viewer' ? value : null;
  } catch {
    return null;
  }
}

class DeviceRoleStore extends Store {
  role: DeviceRole | null = read();

  set(role: DeviceRole): void {
    this.role = role;
    try { localStorage.setItem(DEVICE_ROLE_KEY, role); } catch { /* not remembered */ }
    this.notify();
  }

  clear(): void {
    this.role = null;
    try { localStorage.removeItem(DEVICE_ROLE_KEY); } catch { /* nothing to remove */ }
    this.notify();
  }
}

export const deviceRoleStore = new DeviceRoleStore();

export const getDeviceRole = (): DeviceRole | null => deviceRoleStore.role;
export const setDeviceRole = (role: DeviceRole): void => deviceRoleStore.set(role);
export const clearDeviceRole = (): void => deviceRoleStore.clear();

/** Where a viewer device goes. */
export const SCREEN_PATH = '/present/screen';
