import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: {}, ipcMain: {}, powerMonitor: {} }));
vi.mock('electron-log', () => ({ default: { info: vi.fn() } }));

import { formatCounts } from '../ScrollDiagnostics';

describe('formatCounts', () => {
  it('writes the counts in a fixed order', () => {
    expect(formatCounts({ wheel: 4, seconds: 119.7, ctrl: 0, blocked: 0, clicks: 2, scrollbar: 1 }))
      .toBe('seconds=120 wheel=4 ctrl=0 blocked=0 clicks=2 scrollbar=1');
  });

  it('never lets text through', () => {
    const line = formatCounts({ wheel: 'John 3:16', note: 'private' });
    expect(line).not.toMatch(/John|private/);
    expect(line).toContain('wheel=?');
  });
});
