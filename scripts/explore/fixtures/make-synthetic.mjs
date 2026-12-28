#!/usr/bin/env node
// Writes the synthetic Explore content folder in ./synthetic (badges.json, limits.json, sections/*.json).
//
//   node scripts/explore/fixtures/make-synthetic.mjs [outDir]
//
// One badge, `kth.fixture`, two sections of three steps (know, verses, check). All wording is invented; the verse
// ids are real ones of Genesis 1:1-12 and nothing quotes the Bible. The sizes are tiny, so builds of this folder pass
// `limits.json` (steps of six questions). The builder tests rebuild this folder and compare it with the committed one.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const v = (n) => [1001000 + n, 1001000 + n];
const r = (a, z) => [1001000 + a, 1001000 + z];

function section(key, title, summary, [from, to], knowTo, qs, extra) {
  return {
    format: 'explore-section/2', badge: 'kth.fixture', section: key, lang: 'en', revision: 1,
    title, summary, target: { minutes: 9, steps: 3 },
    passages: [r(from, to)], reading: [r(from, to)], keyVerses: [v(from + 1), v(to - 1)], noBlank: [],
    connected: [],
    points: [1, 2, 3].map((n) => ({ key: `p${n}`, range: v(from + n - 1), title: extra.points[n - 1] })),
    people: {}, quotes: [],
    steps: [
      { key: extra.know[0], stage: 'know', title: extra.know[1], range: [r(from, knowTo)], fill: [{ kind: 'blanks', count: 2, help: 'bank' }] },
      { key: extra.keys[0], stage: 'verses', title: extra.keys[1], range: [r(from, to)], fill: [{ kind: 'blanks', count: 2, help: 'bank', from: 'key' }, { kind: 'blanks', count: 1, help: 'letters', from: 'key' }] },
      { key: 'check', stage: 'check', title: 'Section check', range: [r(from, to)], fill: [{ kind: 'review', count: 2 }] },
    ],
    questions: qs.map((q, i) => ({ id: `q${String(i + 1).padStart(3, '0')}`, ...q })),
  };
}

const seq = (...items) => items.map(([text, n]) => ({ text, verses: v(n) }));

const a = section('a', 'The lantern keeper', 'An invented tale of a keeper who lights lanterns along a river path.', [1, 6], 4, [
  { step: 'lantern-path', kind: 'choice', tier: 1, verses: [v(1)], ask: 'Who lit the lanterns along the river path?', right: 'Mira the keeper', wrong: ['Tomas the baker', 'Old Perrin', 'A traveling singer'], typed: ['mira', 'mira the keeper', 'the keeper'], why: 'Mira the keeper lit every lantern on the path.' },
  { step: 'lantern-path', kind: 'truefalse', tier: 1, verses: [v(2)], say: 'Mira lit the lanterns at dawn.', answer: false, why: 'She lit them at dusk, when the light faded.' },
  { step: 'lantern-path', kind: 'sequence', tier: 2, verses: [r(1, 3)], ask: 'Put these in the order Mira did them.', items: seq(['Fills the oil jars', 1], ['Trims every wick', 2], ['Lights the first lantern', 3]), why: 'She filled, trimmed, then lit.' },
  { step: 'lantern-path', kind: 'match', tier: 3, verses: [r(3, 4)], ask: 'Match each lantern with its color.', pairs: [['First lantern', 'Green'], ['Middle lantern', 'Amber'], ['Last lantern', 'Blue']], why: 'Each lantern had its own color.' },
  { step: 'keys', kind: 'choice', tier: 2, verses: [v(2)], ask: 'How many jars of oil did Mira carry?', right: 'Seven', wrong: ['Three', 'Nine', 'Twelve'], typed: ['seven', '7'], why: 'Mira carried seven jars of oil.' },
  { step: 'keys', kind: 'truefalse', tier: 2, verses: [v(5)], say: 'The last lantern stood on the hill.', answer: true, why: 'The last lantern stood on the hill above the path.' },
  { step: 'keys', kind: 'sequence', tier: 3, verses: [r(4, 6)], ask: 'Put these in the order of the night.', items: seq(['The path is cleared', 4], ['The oil is poured', 5], ['The hill is climbed', 6]), why: 'The night followed this order.' },
  { step: 'check', kind: 'choice', tier: 2, verses: [r(1, 2)], ask: 'What did Mira use to carry the flame?', right: 'A clay lamp', wrong: ['A copper pot', 'A glass bell', 'A wooden torch'], why: 'She carried the flame in a clay lamp.' },
  { step: 'check', kind: 'truefalse', tier: 1, verses: [v(3)], say: 'Mira worked alone on the path.', answer: true, why: 'No one helped her light the lanterns.' },
  { step: 'check', kind: 'match', tier: 2, verses: [r(4, 5)], ask: 'Match each tool with its use.', pairs: [['Hook', 'Hang the lantern'], ['Funnel', 'Pour the oil'], ['Shears', 'Trim the wick']], why: 'Each tool had one use.' },
  { step: 'check', kind: 'sequence', tier: 3, verses: [r(1, 6)], ask: 'Put these places in the order Mira reached them.', items: seq(['The river bank', 1], ['The stone bridge', 3], ['The market steps', 5], ['The hill top', 6]), why: 'She walked from the bank up to the hill.' },
], { points: ['The jars are filled', 'The lanterns are lit', 'The hill lantern shines'], know: ['lantern-path', 'The lantern path'], keys: ['keys', 'The key verses'] });

const b = section('b', 'The harbor at dawn', 'An invented tale of a crew that sails out with the tide.', [7, 12], 10, [
  { step: 'harbor-morning', kind: 'choice', tier: 1, verses: [v(7)], ask: 'Which boat left the harbor first?', right: 'The red cutter', wrong: ['The grey barge', 'The small skiff', 'The old ferry'], typed: ['red cutter', 'the red cutter', 'cutter'], why: 'The red cutter left before the others.' },
  { step: 'harbor-morning', kind: 'truefalse', tier: 1, verses: [v(8)], say: 'The tide was coming in when the boats left.', answer: true, why: 'The tide was high and rising as they left.' },
  { step: 'harbor-morning', kind: 'sequence', tier: 2, verses: [r(7, 9)], ask: 'Put these in the order they happened.', items: seq(['Ropes are untied', 7], ['Sails go up', 8], ['The cutter clears the pier', 9]), why: 'First the ropes, then the sails, then the pier.' },
  { step: 'harbor-morning', kind: 'match', tier: 3, verses: [r(9, 10)], ask: 'Match each crew member with the job.', pairs: [['Helmsman', 'Steers the boat'], ['Lookout', 'Watches for rocks'], ['Cook', 'Feeds the crew']], why: 'Each member had one job.' },
  { step: 'harbor-morning', kind: 'choice', tier: 2, spare: true, verses: [v(8)], ask: 'What held the red cutter at the pier?', right: 'The long hemp rope', wrong: ['The short chain', 'The thin cord', 'The old strap'], why: 'A long hemp rope held the cutter.' },
  { step: 'harbor-keys', kind: 'choice', tier: 2, verses: [v(8)], ask: 'How many nets did the crew cast?', right: 'Five', wrong: ['Two', 'Eight', 'Ten'], typed: ['five', '5'], why: 'The crew cast five nets.' },
  { step: 'harbor-keys', kind: 'truefalse', tier: 2, verses: [v(11)], say: 'The crew returned before the sun set.', answer: false, why: 'They came back after dark, with the lamps lit.' },
  { step: 'harbor-keys', kind: 'sequence', tier: 3, verses: [r(10, 12)], ask: 'Put these in the order of the afternoon.', items: seq(['The nets are hauled in', 10], ['The catch is sorted', 11], ['The boat is tied up', 12]), why: 'They hauled, sorted, then tied up.' },
  { step: 'check', kind: 'choice', tier: 2, verses: [r(7, 8)], ask: 'What color was the lookout’s flag?', right: 'Yellow', wrong: ['Crimson', 'Silver', 'Purple'], why: 'The lookout flew a yellow flag.' },
  { step: 'check', kind: 'truefalse', tier: 1, verses: [v(9)], say: 'The cook stayed on shore.', answer: false, why: 'The cook sailed with the crew and fed them.' },
  { step: 'check', kind: 'match', tier: 2, verses: [r(10, 11)], ask: 'Match each catch with its basket.', pairs: [['Silver fish', 'Basket one'], ['Crabs', 'Basket two'], ['Eels', 'Basket three']], why: 'Each catch went in its own basket.' },
  { step: 'check', kind: 'sequence', tier: 3, verses: [r(7, 12)], ask: 'Put these parts of the day in order.', items: seq(['The harbor wakes', 7], ['The nets go out', 8], ['The tide turns', 10], ['The crew goes home', 12]), why: 'The day ran from waking to going home.' },
], { points: ['The ropes are untied', 'The nets go out', 'The boat is tied up'], know: ['harbor-morning', 'The harbor at dawn'], keys: ['harbor-keys', 'The key verses'] });

const badges = {
  badges: [{
    key: 'kth.fixture', version: 1, books: [1], title: { en: 'Fixture tour' }, difficulty: 'easy', art: 'fixture',
    groups: [{ key: 'g1', title: { en: 'Group one' } }],
    levels: [
      { level: 1, electives: 1, stages: [
        { minutes: 6, mix: 'sections', help: 'bank', needsReviews: 1, gapDays: 0 },
        { minutes: 8, mix: 'mixed', help: 'letters', needsReviews: 2, gapDays: 2 },
        { minutes: 10, mix: 'book', help: 'none', needsReviews: 3, gapDays: 2 },
      ] },
      { level: 2, electives: 1, emblem: { art: 'star-silver', x: 40, y: 82 }, stages: [{ minutes: 8, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }] },
    ],
    sections: [
      { key: 'a', group: 'g1', required: true },
      { key: 'b', group: 'g1', required: false, after: [{ section: 'a', locked: false }] },
    ],
  }],
};

const limits = { STEP_Q: [6, 15], VERSE_STEP_Q: [6, 12], STEP_SECONDS: [0, 3600] };

const out = process.argv[2] ?? join(here, 'synthetic');
mkdirSync(join(out, 'sections'), { recursive: true });
const put = (file, data) => writeFileSync(join(out, file), `${JSON.stringify(data, null, 2)}\n`);
put('badges.json', badges);
put('limits.json', limits);
put('sections/fixture.a.json', a);
put('sections/fixture.b.json', b);
