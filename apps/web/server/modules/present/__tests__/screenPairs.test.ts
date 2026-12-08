import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createPresentRoutes } from '../presentRoutes';
import { PresentStore } from '../PresentStore';
import { PresentHub } from '../PresentHub';
import { ScreenPairs, PAIR_TTL_MS, LINKED_GRACE_MS, MAX_PENDING } from '../screenPairs';
import type { DatabaseManager } from '../../../DatabaseManager';
import type { CreateSessionResponse } from '../../../../src/modules/present/lib/protocol';

describe('ScreenPairs', () => {
  let t: number;
  let pairs: ScreenPairs;
  beforeEach(() => {
    t = 1_000_000;
    pairs = new ScreenPairs(() => t);
  });

  it('mints 6-character Crockford codes', () => {
    const c = pairs.create()!;
    expect(c.pairCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(Date.parse(c.expiresAt)).toBe(t + PAIR_TTL_MS);
  });

  it('reads waiting, then linked, and refuses a second link', () => {
    const { pairCode, screenSecret } = pairs.create()!;
    expect(pairs.read(pairCode, screenSecret)).toEqual({ status: 'waiting' });
    expect(pairs.link(pairCode, 'ABCD2345')).toBe(true);
    expect(pairs.read(pairCode, screenSecret)).toEqual({ status: 'linked', joinCode: 'ABCD2345' });
    expect(pairs.link(pairCode, 'ZZZZ2345')).toBe(false);
  });

  it('expires waiting codes after 30 minutes', () => {
    const { pairCode, screenSecret } = pairs.create()!;
    t += PAIR_TTL_MS;
    expect(pairs.read(pairCode, screenSecret)).toBeNull();
    expect(pairs.link(pairCode, 'ABCD2345')).toBe(false);
    expect(pairs.size).toBe(0);
  });

  it('keeps linked entries readable for 10 more minutes', () => {
    const { pairCode, screenSecret } = pairs.create()!;
    t += PAIR_TTL_MS - 1000;
    pairs.link(pairCode, 'ABCD2345');
    t += LINKED_GRACE_MS - 1;
    expect(pairs.read(pairCode, screenSecret)).not.toBeNull();
    t += 2;
    expect(pairs.read(pairCode, screenSecret)).toBeNull();
  });

  it('caps pending codes, and linked ones do not count', () => {
    let first = '';
    for (let i = 0; i < MAX_PENDING; i++) {
      const c = pairs.create();
      expect(c).not.toBeNull();
      if (i === 0) first = c!.pairCode;
    }
    expect(pairs.create()).toBeNull();
    pairs.link(first, 'ABCD2345');
    expect(pairs.create()).not.toBeNull();
  });

  it('refuses a read without the screen secret, or with a wrong one', () => {
    const { pairCode, screenSecret } = pairs.create()!;
    expect(screenSecret.length).toBeGreaterThanOrEqual(22); // 128 bits, base64url
    expect(pairs.read(pairCode, undefined)).toBeNull();
    expect(pairs.read(pairCode, 'wrong')).toBeNull();
    expect(pairs.read(pairCode, screenSecret)).toEqual({ status: 'waiting' });
  });

  it('answers unknown codes with null', () => {
    expect(pairs.read('AAAAAA', 'x')).toBeNull();
    expect(pairs.link('AAAAAA', 'ABCD2345')).toBe(false);
  });
});

describe('screen pairing routes', () => {
  const fakeDb = { getBibleRepo: () => null } as unknown as DatabaseManager;
  let dir: string;
  let store: PresentStore;
  let hub: PresentHub;
  let app: express.Express;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'present-screens-'));
    store = new PresentStore(join(dir, 'present.db'));
    hub = new PresentHub();
    app = express();
    app.use(express.json());
    app.use('/api/present', createPresentRoutes({ db: fakeDb, appStateDir: dir, store, hub }));
  });
  afterEach(() => {
    hub.dispose();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function session(): Promise<CreateSessionResponse> {
    const res = await request(app).post('/api/present/sessions').send({});
    return res.body as CreateSessionResponse;
  }

  it('pairs a waiting screen with a controller session', async () => {
    const created = await request(app).post('/api/present/screens').send({});
    expect(created.status).toBe(201);
    const { pairCode, screenSecret } = created.body as { pairCode: string; screenSecret: string };
    const read = (): request.Test => request(app).get(`/api/present/screens/${pairCode}`).set('X-Screen-Secret', screenSecret);

    expect((await read()).body).toEqual({ status: 'waiting' });
    // No secret, no answer: pair codes cannot be walked to collect join codes.
    expect((await request(app).get(`/api/present/screens/${pairCode}`)).status).toBe(404);
    expect((await request(app).get(`/api/present/screens/${pairCode}`).set('X-Screen-Secret', 'nope')).status).toBe(404);

    const s = await session();
    const linked = await request(app)
      .post(`/api/present/s/${s.sessionId}/screens`)
      .set('X-Present-Token', s.controlToken)
      .send({ pairCode });
    expect(linked.status).toBe(200);
    expect(linked.body).toEqual({ joinCode: s.joinCode });

    const after = await read();
    expect(after.body).toEqual({ status: 'linked', joinCode: s.joinCode });
    // The screen's view never carries a control token.
    expect(JSON.stringify(after.body)).not.toContain(s.controlToken);
  });

  it('refuses a link without the control token', async () => {
    const { pairCode } = (await request(app).post('/api/present/screens').send({})).body as { pairCode: string };
    const s = await session();
    const res = await request(app)
      .post(`/api/present/s/${s.sessionId}/screens`)
      .set('X-Present-Token', 'nope')
      .send({ pairCode });
    expect(res.status).toBe(404);
  });

  it('404s an unknown or already linked code, and throttles guessing', async () => {
    const s = await session();
    const link = (pairCode: string) => request(app)
      .post(`/api/present/s/${s.sessionId}/screens`)
      .set('X-Present-Token', s.controlToken)
      .send({ pairCode });
    expect((await request(app).get('/api/present/screens/AAAAAA').set('X-Screen-Secret', 'x')).status).toBe(404);
    for (let i = 0; i < 9; i++) expect((await link('AAAAAA')).status).toBe(404);
    expect((await link('AAAAAA')).status).toBe(429);
  });

  it('throttles guessing on the read route too', async () => {
    let last = 0;
    for (let i = 0; i < 15; i++) last = (await request(app).get('/api/present/screens/AAAAAA')).status;
    expect(last).toBe(429);
  });

  it('rate limits screen requests per address', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await request(app).post('/api/present/screens').send({})).status).toBe(201);
    }
    expect((await request(app).post('/api/present/screens').send({})).status).toBe(429);
  });
});
