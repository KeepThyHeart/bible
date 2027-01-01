import { describe, it, expect, beforeEach, vi } from 'vitest';

const { app, log, kept } = vi.hoisted(() => {
  const kept: string[] = [];
  const transports = { file: { level: 'warn' as string | false }, console: { level: 'debug' as string | false } };
  return {
    kept,
    app: { isPackaged: true, getVersion: () => '1.2.3' },
    log: { transports, info: (m: string) => { if (transports.file.level === 'info') kept.push(m); } },
  };
});
vi.mock('electron', () => ({ app }));
vi.mock('electron-log', () => ({ default: log }));

import { logStartup, setDetailedLogging } from '../logLevel';

describe('log level', () => {
  beforeEach(() => {
    kept.length = 0;
    app.isPackaged = true;
    log.transports.console.level = 'debug';
  });

  it('keeps the version line, then only warnings and errors, when off', () => {
    logStartup(false);
    expect(kept).toEqual([expect.stringContaining('1.2.3')]);
    expect(log.transports.file.level).toBe('warn');
    expect(log.transports.console.level).toBe('warn');
  });

  it('keeps routine activity when on', () => {
    logStartup(true);
    expect(log.transports.file.level).toBe('info');
  });

  it('leaves a development console, and one that was switched off, alone', () => {
    log.transports.console.level = false;
    setDetailedLogging(true);
    expect(log.transports.console.level).toBe(false);
    app.isPackaged = false;
    log.transports.console.level = 'debug';
    setDetailedLogging(false);
    expect(log.transports.console.level).toBe('debug');
  });
});
