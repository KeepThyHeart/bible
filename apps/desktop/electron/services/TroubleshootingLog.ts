/**
 * Extra troubleshooting lines, recorded only while "Record extra troubleshooting details"
 * (Preferences > Diagnostics, off by default) is on.
 *
 * Kept in `{userData}/diagnostics/troubleshooting.log`, apart from the app's main log, so a report can
 * carry these lines and nothing else. They leave the computer only inside an issue report the user sends
 * with "Include diagnostic information" ticked. Turning the setting off deletes the file.
 *
 * Callers pass fixed words and numbers only: never text, passages, paths or names. Times are in UTC
 * (reports promise not to include the time zone).
 */
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import log from 'electron-log';

/** Enough for several nights; a report stays far below the server's size limit. */
export const MAX_LINES = 100;

export class TroubleshootingLog {
  constructor(
    private readonly isEnabled: () => boolean,
    private readonly filePath = path.join(app.getPath('userData'), 'diagnostics', 'troubleshooting.log'),
  ) {}

  add(line: string): void {
    if (!this.isEnabled()) return;
    try {
      const lines = [...this.read(), `${new Date().toISOString()} ${line}`].slice(-MAX_LINES);
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, `${lines.join('\n')}\n`, 'utf-8');
    } catch (err) {
      log.warn('[diagnostics] could not write the troubleshooting details:', err);
    }
  }

  /** The recorded lines; none while the setting is off. */
  lines(): string[] {
    return this.isEnabled() ? this.read() : [];
  }

  clear(): void {
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch (err) {
      log.warn('[diagnostics] could not delete the troubleshooting details:', err);
    }
  }

  private read(): string[] {
    try {
      return fs.readFileSync(this.filePath, 'utf-8').split('\n').filter(Boolean);
    } catch {
      return []; // not written yet
    }
  }
}
