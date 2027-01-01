/**
 * How much the app's log keeps. Warnings and errors always; routine activity (`info`) only while
 * "Record extra troubleshooting details" (Preferences > Diagnostics, off by default) is on.
 *
 * A packaged app's console follows the same level: on Linux the desktop may save an app's output in
 * the system journal. Development builds keep their full console.
 */
import { app } from 'electron';
import log from 'electron-log';

export function setDetailedLogging(on: boolean): void {
  const level = on ? 'info' : 'warn';
  log.transports.file.level = level;
  // `false`: the console was switched off because it could not be written to.
  if (app.isPackaged && log.transports.console.level !== false) log.transports.console.level = level;
}

/** One line at every start, whatever the setting: an error means little without the version. */
export function logStartup(detailed: boolean): void {
  setDetailedLogging(true);
  log.info(`Started version ${app.getVersion()} (${process.platform} ${process.arch})`);
  setDetailedLogging(detailed);
}

// On load, and imported first in main.ts: nothing routine is written before the setting is read.
setDetailedLogging(false);
