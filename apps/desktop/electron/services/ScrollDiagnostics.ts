/**
 * Local log lines for one bug: touchpad scrolling that stops after the computer sleeps (Windows),
 * while the rest of the app keeps working.
 *
 * After a wake (or a long idle) each window counts its scroll input for a while
 * (`src/ui/utils/scrollDiagnostics.ts`) and reports the counts here; this side counts what Electron
 * itself handed to the window. Compare the two in the log:
 * (Electron's count runs higher than the page's: only zero or not matters.)
 *   - both 0 while the reader was scrolling: the input never reached the app (Electron or Windows);
 *   - Electron > 0, page 0: it was lost on the way to the page;
 *   - page > 0 and `blocked`: our own code cancelled it (with `ctrl`, as a text size change).
 *
 * Only counts and times are logged, all tagged `[scroll-diag]`, and only to the local log file.
 */
import { BrowserWindow, ipcMain, powerMonitor, type WebContents } from 'electron';
import log from 'electron-log';

const TAG = '[scroll-diag]';
const REASONS = ['wake', 'idle', 'scrollbar'];
const COUNTS = ['seconds', 'wheel', 'ctrl', 'blocked', 'clicks', 'scrollbar'] as const;

/** Electron's own count of wheel input, per window being watched. */
const watched = new Map<number, { wheel: number; stop: () => void }>();

function watch(contents: WebContents): void {
  const id = contents.id;
  watched.get(id)?.stop();
  const onInput = (_event: unknown, input: { type: string }): void => {
    if (input.type === 'mouseWheel') entry.wheel++;
  };
  const stop = (): void => {
    watched.delete(id);
    if (!contents.isDestroyed()) contents.removeListener('input-event', onInput);
  };
  const entry = { wheel: 0, stop };
  watched.set(id, entry);
  contents.on('input-event', onInput);
  contents.once('destroyed', () => watched.delete(id));
}

/** The counts as one line. Anything that is not a plain count is dropped: a window cannot log text here. */
export function formatCounts(report: unknown): string {
  const values = (report ?? {}) as Record<string, unknown>;
  return COUNTS.map((key) => {
    const n = values[key];
    return `${key}=${typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : '?'}`;
  }).join(' ');
}

export function startScrollDiagnostics(): void {
  for (const event of ['suspend', 'resume', 'lock-screen', 'unlock-screen'] as const) {
    // `as 'resume'`: Electron types each event name as its own overload.
    powerMonitor.on(event as 'resume', () => {
      log.info(`${TAG} computer: ${event}`);
      if (event !== 'resume' && event !== 'unlock-screen') return;
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('scroll-diag:wake');
      }
    });
  }

  ipcMain.on('scroll-diag:start', (event, reason: unknown) => {
    if (typeof reason !== 'string' || !REASONS.includes(reason)) return;
    watch(event.sender);
    log.info(`${TAG} window ${event.sender.id}: watching after ${reason}`);
  });

  ipcMain.on('scroll-diag:report', (event, report: unknown) => {
    const entry = watched.get(event.sender.id);
    if (!entry) return;
    log.info(`${TAG} window ${event.sender.id}: electron-wheel=${entry.wheel} page: ${formatCounts(report)}`);
    entry.stop();
  });
}
