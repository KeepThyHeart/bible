import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('electron', () => ({ app: { getPath: vi.fn(() => os.tmpdir()) } }));
vi.mock('electron-log', () => ({ default: { warn: vi.fn() } }));

import { MAX_LINES, TroubleshootingLog } from '../TroubleshootingLog';

describe('TroubleshootingLog', () => {
  let dir: string;
  let file: string;
  let on: boolean;
  let details: TroubleshootingLog;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'troubleshooting-'));
    file = path.join(dir, 'diagnostics', 'troubleshooting.log');
    on = true;
    details = new TroubleshootingLog(() => on, file);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes nothing while the setting is off', () => {
    on = false;
    details.add('computer: resume');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('keeps lines across restarts, with UTC times', () => {
    details.add('computer: resume');
    expect(new TroubleshootingLog(() => true, file).lines()).toEqual([expect.stringMatching(/^\d{4}-.*Z computer: resume$/)]);
  });

  it('offers no lines once the setting is off, and clear() deletes them', () => {
    details.add('computer: resume');
    on = false;
    expect(details.lines()).toEqual([]);
    details.clear();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('keeps only the newest lines', () => {
    for (let i = 0; i < MAX_LINES + 5; i++) details.add(`line ${i}`);
    expect(details.lines()).toHaveLength(MAX_LINES);
    expect(details.lines().at(-1)).toMatch(/line 104$/);
  });
});
