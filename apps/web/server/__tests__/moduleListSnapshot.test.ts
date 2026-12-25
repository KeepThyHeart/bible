/**
 * Characterization of the read routes `/modules`, `/books`, `/module-sections` (G6). The snapshot was recorded
 * against the hand-written routes before they moved onto core's ModuleListService and must not change.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DatabaseManager } from '../DatabaseManager';
import { createModuleRoutes } from '../routes/moduleRoutes';
import type { SiteSettings } from '../siteSettings';
import { TEST_DATA_DIR, TEST_MODULES_DIR } from './testDataDir';

let db: DatabaseManager;
const appFor = (s: SiteSettings | null) => {
  const app = express();
  app.use('/api', createModuleRoutes(db, s));
  return app;
};

beforeAll(() => {
  db = new DatabaseManager(TEST_DATA_DIR, TEST_MODULES_DIR);
});

function settingsFor(): SiteSettings {
  const mods = db.getModuleMetadataRepo().getAll();
  const key = (type: string) => Object.fromEntries(
    mods.filter((m) => m.moduleType === type).map((m, i) => [(m.abbreviation || m.getAbbreviation())!.toLowerCase(), {
      active: i % 2 === 0, shortName: i === 0 ? 'Short' : undefined, title: i === 0 ? 'Renamed' : undefined,
      description: i === 0 ? 'Desc' : undefined, sortOrder: i,
    }]));
  return {
    about: 'About text',
    bibles: { modules: key('bible'), sections: [{ title: 'S', helpText: 'h', modules: Object.keys(key('bible')) }] },
    commentaries: { modules: key('commentary'), sections: [] },
    dictionaries: { modules: key('dictionary'), sections: [] },
  };
}

describe('module list routes (snapshot)', () => {
  it('/modules with no settings is []', async () => {
    expect((await request(appFor(null)).get('/api/modules')).body).toEqual([]);
  });
  it.each([undefined, 'bible', 'commentary', 'dictionary', 'topical_index'])('/modules type=%s with settings', async (type) => {
    const res = await request(appFor(settingsFor())).get('/api/modules').query(type ? { type } : {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchSnapshot();
  });
  it('/module-sections unconfigured and configured', async () => {
    expect((await request(appFor(null)).get('/api/module-sections')).body).toMatchSnapshot();
    expect((await request(appFor(settingsFor())).get('/api/module-sections')).body).toMatchSnapshot();
  });
  it('/books', async () => {
    const res = await request(appFor(null)).get('/api/books');
    expect(res.status).toBe(200);
    expect(res.body).toMatchSnapshot();
  });
});
