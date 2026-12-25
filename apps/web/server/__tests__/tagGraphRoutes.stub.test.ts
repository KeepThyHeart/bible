/**
 * Tag graph routes over a stubbed DatabaseManager (the real-DB suite in
 * tagGraphRoutes.test.ts skips when tag_graph.db is absent). Pins the wire
 * behaviour the service refactor must keep, including the unvalidated
 * category on /entity/* and the validated one on /search.
 */
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createTagGraphRoutes } from '../routes/tagGraphRoutes';
import type { DatabaseManager } from '../DatabaseManager';

function makeApp(repo: unknown, enabled = true) {
  const db = {
    getTagGraphRepo: () => repo,
    getTopicalIndexRepo: () => null,
  } as unknown as DatabaseManager;
  const app = express();
  app.use('/api/taggraph', createTagGraphRoutes(db, { enabled }));
  return app;
}

describe('tag graph routes (stubbed db)', () => {
  it('rejects bad search categories with 400 before the repo is touched, even without a repo', async () => {
    const res = await request(makeApp(null)).get('/api/taggraph/search?q=a&categories=people,bogus');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('Invalid categories');
  });

  it('searches and caps results at 200', async () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ id: String(i) }));
    const searchEntities = vi.fn(() => rows);
    const res = await request(makeApp({ searchEntities })).get('/api/taggraph/search?q=a&categories=people');
    expect(res.body).toHaveLength(200);
    expect(searchEntities).toHaveBeenCalledWith('a', ['people']);
    expect((await request(makeApp({ searchEntities })).get('/api/taggraph/search')).body).toEqual([]);
  });

  it('answers entity lookups: 404 messages, specific getters, unvalidated category passthrough', async () => {
    const none = await request(makeApp(null)).get('/api/taggraph/entity/people/x');
    expect(none.status).toBe(404);
    expect(none.body.error.message).toBe('Tag graph not available');

    const getEntity = vi.fn(() => undefined);
    const repo = { getPerson: () => ({ id: 'p1', name: 'Adam' }), getEntity };
    const app = makeApp(repo);
    expect((await request(app).get('/api/taggraph/entity/people/p1')).body).toEqual({ id: 'p1', name: 'Adam' });
    const missing = await request(app).get('/api/taggraph/entity/odd/zz');
    expect(missing.status).toBe(404);
    expect(missing.body.error.message).toBe('Entity not found');
    expect(getEntity).toHaveBeenCalledWith('zz', 'odd');
  });

  it('serves genealogy: empty dataset when disabled or missing, cache header when built', async () => {
    const empty = { module: '', persons: [], edges: [], lineages: [], sources: [] };
    expect((await request(makeApp(null, false)).get('/api/taggraph/genealogy')).body).toEqual(empty);
    const noRepo = await request(makeApp(null)).get('/api/taggraph/genealogy');
    expect(noRepo.body).toEqual(empty);
    expect(noRepo.headers['cache-control']).toBeUndefined();
    const ds = { module: 'genealogy', persons: [{ id: 'a' }], edges: [], lineages: [], sources: [] };
    const ok = await request(makeApp({ getGenealogyDataset: () => ds })).get('/api/taggraph/genealogy');
    expect(ok.body).toEqual(ds);
    expect(ok.headers['cache-control']).toBe('public, max-age=3600');
  });

  it('maps verse entities, validates the verse id, and returns [] when disabled', async () => {
    const repo = { getEntitiesForVerse: () => [{ entityId: 'e', category: 'people', name: 'N', notes: 'x', source: 's' }] };
    const app = makeApp(repo);
    expect((await request(app).get('/api/taggraph/verse/1001001')).body).toEqual([
      { entity_id: 'e', category: 'people', name: 'N', notes: 'x', source: 's' },
    ]);
    expect((await request(app).get('/api/taggraph/verse/abc')).status).toBe(400);
    expect((await request(makeApp(repo, false)).get('/api/taggraph/verse/1001001')).body).toEqual([]);
  });

  it('answers 500 with the route text when the repo throws', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(makeApp({ getFacetsForEntity: () => { throw new Error('boom'); } })).get('/api/taggraph/entity/people/x/facets');
    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe('Failed to get entity facets');
    spy.mockRestore();
  });
});
