/**
 * Troubleshooting lines for one bug: touchpad scrolling that stops after the computer sleeps (Windows),
 * while the rest of the app keeps working.
 *
 * After a wake (or a long idle) each window counts its scroll input for a while
 * (`src/ui/utils/scrollDiagnostics.ts`) and reports the counts here; this side counts what Electron
 * itself handed to the window. Compare the two:
 * (Electron's count runs higher than the page's: only zero or not matters.)
 *   - both 0 while the reader was scrolling: the input never reached the app (Electron or Windows);
 *   - Electron > 0, page 0: it was lost on the way to the page;
 *   - page > 0 and `blocked`: our own code cancelled it (with `ctrl`, as a text size change).
 *
 * Only event names and counts are recorded, and only while the user has the setting on
 * (`TroubleshootingLog`).
 */
import { BrowserWindow, ipcMain, powerMonitor, type WebContents } from 'electron';
import type { TroubleshootingLog } from './TroubleshootingLog';

const REASONS = ['wake', 'idle', 'scrollbar'];
const COUNTS = ['seconds', 'wheel', 'ctrl', 'blocked', 'clicks', 'scrollbar'] as const;

/** Per window being watched: Electron's own count of wheel input, and the page's latest counts. */
const watched = new Map<number, { wheel: number; counts: string | null; stop: () => void }>();

function watch(contents: WebContents, record: (line: string) => void): void {
  const id = contents.id;
  watched.get(id)?.stop();
  const onInput = (_event: unknown, input: { type: string }): void => {
    if (input.type === 'mouseWheel') entry.wheel++;
  };
  // Also when the window closes mid-watch: restarting is what a reader does when scrolling has failed.
  const stop = (): void => {
    if (watched.get(id) !== entry) return;
    watched.delete(id);
    if (entry.counts) record(`scroll window ${id}: electron-wheel=${entry.wheel} page: ${entry.counts}`);
    if (contents.isDestroyed()) return;
    contents.removeListener('input-event', onInput);
    contents.removeListener('destroyed', stop);
  };
  const entry = { wheel: 0, counts: null as string | null, stop };
  watched.set(id, entry);
  contents.on('input-event', onInput);
  contents.once('destroyed', stop);
}

/** The counts as one line. Anything that is not a plain count is dropped: a window cannot log text here. */
export function formatCounts(report: unknown): string {
  const values = (report ?? {}) as Record<string, unknown>;
  return COUNTS.map((key) => {
    const n = values[key];
    return `${key}=${typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : '?'}`;
  }).join(' ');
}

export function startScrollDiagnostics(troubleshooting: TroubleshootingLog): void {
  const record = (line: string): void => troubleshooting.add(line);

  for (const event of ['suspend', 'resume', 'lock-screen', 'unlock-screen'] as const) {
    // `as 'resume'`: Electron types each event name as its own overload.
    powerMonitor.on(event as 'resume', () => {
      record(`computer: ${event}`);
      if (event !== 'resume' && event !== 'unlock-screen') return;
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('scroll-diag:wake');
      }
    });
  }

  ipcMain.on('scroll-diag:start', (event, reason: unknown) => {
    if (typeof reason !== 'string' || !REASONS.includes(reason)) return;
    watch(event.sender, record);
    record(`scroll window ${event.sender.id}: watching after ${reason}`);
  });

  // Sent every few seconds while a window counts; written once, when the watch or the window ends.
  ipcMain.on('scroll-diag:report', (event, report: unknown, done: unknown) => {
    const entry = watched.get(event.sender.id);
    if (!entry) return;
    entry.counts = formatCounts(report);
    if (done === true) entry.stop();
  });
}
