import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { UsageCollector } from '../collector.js';
import { openStatsStore, type StatsStore } from '../store.js';
import type { Place } from '../types.js';

const dirs: string[] = [];
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }); });
function tmp(): string { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ucoll-')); dirs.push(d); return path.join(d, 'stats.db'); }

let seq = 0;
function visit(c: UsageCollector, place: Place, restricted = false, ip?: string, ua = 'UA-Test/1.0') {
  c.record({ ip: ip ?? `198.51.100.${seq % 250}.${seq++}`, ua: ua + seq, place, restricted, device: 'computer', views: 1, events: [], lang: 'en' });
}
const k = 10;
const mk = (store: StatsStore, now: () => Date) => new UsageCollector({ store, k, site: 'test', retentionDays: null, now });
const rows = (s: StatsStore, sql: string) => s.db.prepare(sql).all() as any[];
const austin: Place = { country: 'US', region: 'Texas', city: 'Austin', lat: 30.27, lon: -97.74 };

describe('collector', () => {
  it('small town: no region/city row under k in the DB', () => {
    const file = tmp(); const s = openStatsStore(file);
    const c = mk(s, () => new Date('2026-05-01T12:00:00Z'));
    for (let i = 0; i < 30; i++) visit(c, austin);
    for (let i = 0; i < 3; i++) visit(c, { country: 'US', region: 'Texas', city: 'Smallville' });
    for (let i = 0; i < 4; i++) visit(c, { country: 'US', region: 'Wyoming', city: 'Tiny' });
    for (let i = 0; i < 2; i++) visit(c, { country: 'KP', region: null, city: null }, true);
    c.flush();
    expect(rows(s, "SELECT * FROM geo WHERE region <> '' AND count < 10")).toEqual([]);
    expect(rows(s, "SELECT * FROM geo WHERE city = 'Smallville' OR region = 'Wyoming'")).toEqual([]);
    expect(rows(s, "SELECT count FROM geo WHERE country='US' AND region='' AND metric='visitors'")).toEqual([{ count: 37 }]);
    expect(rows(s, "SELECT region, city FROM geo WHERE country='KP'").every((r) => r.region === '' && r.city === '')).toBe(true);
    s.close();
  });

  it('whole-day semantics across flushes', () => {
    const s = openStatsStore(tmp());
    const c = mk(s, () => new Date('2026-05-01T12:00:00Z'));
    for (let i = 0; i < 6; i++) visit(c, austin);
    c.flush();
    expect(rows(s, "SELECT * FROM geo WHERE region <> ''")).toEqual([]);
    for (let i = 0; i < 6; i++) visit(c, austin);
    c.flush();
    expect(rows(s, "SELECT count FROM geo WHERE city='Austin' AND metric='visitors'")).toEqual([{ count: 12 }]);
    s.close();
  });

  it('restart mid-day keeps base and adds', () => {
    const file = tmp(); const now = () => new Date('2026-05-01T12:00:00Z');
    let s = openStatsStore(file);
    let c = mk(s, now);
    for (let i = 0; i < 12; i++) visit(c, austin);
    c.stop(); s.close();
    s = openStatsStore(file);
    c = mk(s, now);
    for (let i = 0; i < 3; i++) visit(c, austin);
    c.flush();
    expect(rows(s, "SELECT count FROM geo WHERE city='Austin' AND metric='visitors'")).toEqual([{ count: 15 }]);
    expect(rows(s, "SELECT count FROM counts WHERE scope='' AND metric='visitors'")).toEqual([{ count: 15 }]);
    c.flush();
    expect(rows(s, "SELECT count FROM counts WHERE scope='' AND metric='visitors'")).toEqual([{ count: 15 }]);
    s.close();
  });

  it('rollover counts same visitor on both days and finalizes the previous day', () => {
    const s = openStatsStore(tmp());
    let t = new Date('2026-05-01T23:59:00Z');
    const c = mk(s, () => t);
    c.record({ ip: '203.0.113.7', ua: 'UA', place: austin, restricted: false, device: 'phone', views: 1, events: [] });
    t = new Date('2026-05-02T00:01:00Z');
    c.record({ ip: '203.0.113.7', ua: 'UA', place: austin, restricted: false, device: 'phone', views: 1, events: [] });
    c.record({ ip: '203.0.113.7', ua: 'UA', place: austin, restricted: false, device: 'phone', views: 1, events: [] });
    c.flush();
    const q = (d: string) => rows(s, `SELECT count FROM counts WHERE date='${d}' AND scope='' AND metric='visitors'`);
    expect(q('2026-05-01')).toEqual([{ count: 1 }]);
    expect(q('2026-05-02')).toEqual([{ count: 1 }]);
    expect(rows(s, "SELECT count FROM counts WHERE date='2026-05-02' AND metric='views'")).toEqual([{ count: 2 }]);
    s.close();
  });

  it('retention prunes at rollover', () => {
    const s = openStatsStore(tmp());
    let t = new Date('2026-05-01T10:00:00Z');
    const c = new UsageCollector({ store: s, k, site: 't', retentionDays: 1, now: () => t });
    visit(c, austin); c.flush();
    t = new Date('2026-05-04T10:00:00Z');
    visit(c, austin); c.flush();
    expect(rows(s, "SELECT DISTINCT date FROM counts")).toEqual([{ date: '2026-05-04' }]);
    s.close();
  });

  it('never persists IPs, UAs or hex ids', () => {
    const file = tmp(); const s = openStatsStore(file);
    const c = mk(s, () => new Date('2026-05-01T12:00:00Z'));
    for (let i = 0; i < 12; i++) {
      c.record({ ip: i % 2 ? '203.0.113.7' : '2001:db8::1', ua: 'SecretAgent/9.9 ' + i, place: austin, restricted: false, device: 'phone', views: 1, events: [{ metric: 'search', key: 'keyword' }] });
    }
    c.flush();
    const files = [file, file + '-wal', file + '-shm'].filter((f) => fs.existsSync(f));
    for (const f of files) {
      const txt = fs.readFileSync(f).toString('latin1');
      expect(txt).not.toContain('203.0.113.7');
      expect(txt).not.toContain('2001:db8');
      expect(txt).not.toContain('SecretAgent');
      expect(/[0-9a-fA-F]{32,}/.test(txt)).toBe(false);
    }
    s.close();
  });

  it('rollover() closes a finished day without waiting for the next record', () => {
    const s = openStatsStore(tmp());
    let t = new Date('2026-05-01T23:59:00Z');
    const c = mk(s, () => t);
    for (let i = 0; i < 12; i++) visit(c, austin);
    c.flush();
    for (let i = 0; i < 5; i++) visit(c, austin); // never flushed
    t = new Date('2026-05-02T00:00:30Z');
    expect(rows(s, "SELECT count FROM counts WHERE scope='' AND metric='visitors' AND date='2026-05-01'")).toEqual([{ count: 12 }]);
    c.rollover();
    expect(rows(s, "SELECT count FROM counts WHERE scope='' AND metric='visitors' AND date='2026-05-01'")).toEqual([{ count: 17 }]);
    expect(rows(s, "SELECT * FROM counts WHERE date='2026-05-02'")).toEqual([]);
    s.close();
  });
});
