/**
 * Phase 1 check against a REAL built module (not committed content): every section of every badge
 * gives playable items in two Bible versions. Skipped unless EXPLORE_DB (a built explore_*.db) and
 * EXPLORE_BIBLES (a folder of bible_*.db) are set:
 *   EXPLORE_DB=.../explore_core.db EXPLORE_BIBLES=/Share/data_modules_0.2 npx vitest run src/Explore/__tests__/builtModule
 */
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { ExploreRepository } from '../../Data/Repositories/ExploreRepository';
import { TestSqliteProvider } from '../../__tests__/helpers/TestSqliteProvider';
import { mulberry32 } from '../../Exercises/rng';
import { makeExploreItem } from '../generators';
import type { ExploreTextPort } from '../generators';
import { splitVid } from '../../ReadingPlans/versification';

const DB = process.env.EXPLORE_DB;
const BIBLES = process.env.EXPLORE_BIBLES;
const run = DB && BIBLES ? describe : describe.skip;

function textPort(abbr: string): ExploreTextPort {
  const sql = new TestSqliteProvider(join(BIBLES!, `bible_${abbr}.db`));
  return {
    async getChapter(_t, book, chapter) {
      const lo = book * 1_000_000 + chapter * 1000;
      return sql.queryAll<{ verse_id: number; text: string }>('SELECT verse_id, text FROM bible_verse WHERE verse_id BETWEEN ? AND ? ORDER BY verse_id', [lo + 1, lo + 999])
        .map((r) => ({ id: r.verse_id, book, chapter, verse: splitVid(r.verse_id).verse, text: r.text.replace(/<[^>]*>/g, '') }));
    },
  };
}

run('built Explore module', () => {
  const loadBadges = () => new ExploreRepository(new TestSqliteProvider(DB!)).getBadges('en');
  it('has the four draft badges', () => {
    expect(loadBadges().map((b) => b.def.key).sort()).toEqual(['kth.amos', 'kth.ecclesiastes', 'kth.genesis', 'kth.philippians']);
  });
  for (const abbr of ['kjv', 'asv']) {
    it(`gives playable items for every section and activity in ${abbr}`, async () => {
      const badges = loadBadges();
      const text = textPort(abbr);
      const problems: string[] = [];
      for (const badge of badges) {
        for (const section of badge.def.sections) {
          for (const a of section.activities) {
            for (let seed = 1; seed <= 3; seed++) {
              const r = await makeExploreItem({ badge, section, text, translation: abbr, bookName: (b) => `Book ${b}`, rng: mulberry32(seed) }, a);
              if (!r.ok) problems.push(`${badge.def.key}/${section.key}/${a.key} seed ${seed}: ${r.reason}`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
    }, 120_000);
  }
});
