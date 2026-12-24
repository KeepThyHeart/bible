/**
 * Status of the encrypted user database (is it locked because its key cannot
 * be read?) and a relaunch action for the "locked" banner.
 */
import { app } from 'electron';
import { ipcHandler } from './handler-helper';
import { getUserDbStatus, type UserDbStatus } from '../services/sharedUserDb';

export function registerUserDataHandlers(): void {
  ipcHandler<[], UserDbStatus>('userData:get-status', () => getUserDbStatus());
  ipcHandler<[], void>('userData:relaunch', () => {
    app.relaunch();
    app.quit();
  });
}
