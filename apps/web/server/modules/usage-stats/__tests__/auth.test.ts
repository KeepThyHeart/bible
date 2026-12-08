import { describe, expect, it } from 'vitest';
import { createOperatorAuth } from '../auth.js';

const TOKEN = 't'.repeat(30);
const mk = (allow: string[], extra: Record<string, unknown> = {}) => createOperatorAuth({ token: TOKEN, allowIps: allow, ...extra });

describe('ipAllowed', () => {
  it('matches v4 CIDR, single IPs, v6 CIDR and mapped v4', () => {
    const a = mk(['10.1.0.0/16', '192.0.2.5', '2001:db8::/32']);
    expect(a.ipAllowed('10.1.2.3')).toBe(true);
    expect(a.ipAllowed('10.2.0.1')).toBe(false);
    expect(a.ipAllowed('192.0.2.5')).toBe(true);
    expect(a.ipAllowed('192.0.2.6')).toBe(false);
    expect(a.ipAllowed('2001:db8:1::1')).toBe(true);
    expect(a.ipAllowed('2001:db9::1')).toBe(false);
    expect(a.ipAllowed('::ffff:10.1.9.9')).toBe(true);
    expect(a.ipAllowed('::ffff:11.1.9.9')).toBe(false);
    expect(a.ipAllowed(undefined)).toBe(false);
    expect(a.ipAllowed('garbage')).toBe(false);
  });
  it('an empty list admits nobody and disables the dashboard', () => {
    const a = mk([]);
    expect(a.enabled).toBe(false);
    expect(a.ipAllowed('127.0.0.1')).toBe(false);
    expect(a.login('127.0.0.1', TOKEN)).toEqual({ ok: false, reason: 'denied' });
  });
  it('an empty token disables it', () => {
    expect(createOperatorAuth({ token: '', allowIps: ['0.0.0.0/0'] }).enabled).toBe(false);
  });
});

describe('login and sessions', () => {
  it('denies a wrong or non-string token and a disallowed IP', () => {
    const a = mk(['10.0.0.0/8']);
    expect(a.login('10.0.0.1', 'wrong')).toEqual({ ok: false, reason: 'denied' });
    expect(a.login('10.0.0.1', 42)).toEqual({ ok: false, reason: 'denied' });
    expect(a.login('8.8.8.8', TOKEN)).toEqual({ ok: false, reason: 'denied' });
  });
  it('issues a session that works via cookie, then expires', () => {
    let t = 1_000_000;
    const a = mk(['10.0.0.0/8'], { now: () => t });
    const r = a.login('10.0.0.1', TOKEN);
    if (!r.ok) throw new Error('expected ok');
    expect(r.sessionId).toMatch(/^[0-9a-f]{64}$/);
    expect(r.maxAgeSec).toBe(3600);
    const cookie = `other=1; ${a.cookieName}=${r.sessionId}`;
    expect(a.checkRequest({ cookie })).toBe(true);
    t += 3599_000;
    expect(a.checkRequest({ cookie })).toBe(true);
    t += 2_000;
    expect(a.checkRequest({ cookie })).toBe(false);
  });
  it('logout ends the session', () => {
    const a = mk(['10.0.0.0/8']);
    const r = a.login('10.0.0.1', TOKEN);
    if (!r.ok) throw new Error('expected ok');
    const cookie = `kth_stats=${r.sessionId}`;
    a.logout(cookie);
    expect(a.checkRequest({ cookie })).toBe(false);
  });
  it('rejects unknown session ids', () => {
    expect(mk(['10.0.0.0/8']).checkRequest({ cookie: 'kth_stats=abc' })).toBe(false);
  });
  it('accepts Bearer token only when correct', () => {
    const a = mk(['10.0.0.0/8']);
    expect(a.checkRequest({ authorization: `Bearer ${TOKEN}` })).toBe(true);
    expect(a.checkRequest({ authorization: 'Bearer nope' })).toBe(false);
    expect(a.checkRequest({ authorization: TOKEN })).toBe(false);
    expect(a.checkRequest({})).toBe(false);
  });
  it('limits login attempts per client per minute, then recovers', () => {
    let t = 5_000_000;
    const a = mk(['10.0.0.0/8'], { now: () => t });
    for (let i = 0; i < 5; i++) expect(a.login('10.0.0.1', 'bad')).toEqual({ ok: false, reason: 'denied' });
    expect(a.login('10.0.0.1', TOKEN)).toEqual({ ok: false, reason: 'limited' });
    expect(a.login('10.0.0.2', TOKEN).ok).toBe(true); // other client unaffected
    t += 61_000;
    expect(a.login('10.0.0.1', TOKEN).ok).toBe(true);
  });
});
