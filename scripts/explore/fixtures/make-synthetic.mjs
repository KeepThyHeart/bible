#!/usr/bin/env node
// Writes the synthetic Explore content folder in ./synthetic (badges.json, sections/*.json, catalogs/fixture.json).
//
//   node scripts/explore/fixtures/make-synthetic.mjs [outDir]
//
// One badge, `kth.fixture`, two sections of five steps and a list of six lines each, and a small catalog. All wording
// is invented; the verse ids are real ones of Genesis 1:1-12 and nothing quotes the Bible (synthetic-bible.mjs holds the
// invented verse text the tests use). The builder tests rebuild this folder and compare it with the committed one.
// Format explore-section/5: every section has blanks (blanks/fixture.<section>.txt, marked here by a simple rule), topics, a
// hand-made slips entry for its long key verse and, in one section, a match set and an `explain` question.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEXT } from './synthetic-bible.mjs';
import { writeBlanksLine } from '../blanks.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const v = (n) => [1001000 + n, 1001000 + n];
const r = (a, z) => [1001000 + a, 1001000 + z];

/** Marks of a verse by a simple rule: the first words of 4+ letters, 3 of them (5 in a verse of 12+ words); capitalised words weigh 3. */
function marksOf(tokens) {
  const bare = (t) => t.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
  const skip = new Set(['here', 'there', 'while', 'with', 'from', 'that', 'under', 'toward', 'beside']);
  const at = tokens.map((t, i) => [t, i]).filter(([t]) => bare(t).length >= 4 && !skip.has(bare(t).toLowerCase())).map(([, i]) => i);
  const want = tokens.length >= 12 ? 5 : 3, stride = Math.max(1, Math.floor(at.length / want));
  return at.filter((_, k) => k % stride === 0).slice(0, want).map((i) => ({ at: i, word: bare(tokens[i]), weight: /^[A-Z]/.test(tokens[i]) && i > 0 ? 3 : 2 }));
}
const blanksFile = ([from, to]) => `# Marks of the official version (the synthetic KJV): [word+] weight 3, [word] weight 2.\n${Array.from({ length: to - from + 1 }, (_, i) => {
  const id = 1001000 + from + i, tokens = TEXT.KJV[id].split(' ');
  return writeBlanksLine(id, tokens, marksOf(tokens));
}).join('\n')}\n`;

function section(key, title, summary, [from, to], steps, list, questions, extra = {}) {
  return {
    format: 'explore-section/5', badge: 'kth.fixture', section: key, lang: 'en', revision: 1,
    title, summary,
    passages: [r(from, to)], keyVerses: [v(from), v(from + 2), v(to - 1)], noBlank: [], noPlace: [],
    connected: [],
    people: extra.people ?? {}, quotes: extra.quotes ?? [],
    steps,
    list: {
      type: 'events',
      items: list.map(([n, text], i) => ({ key: `e${String(i + 1).padStart(2, '0')}`, text, verses: v(n) })),
      groups: extra.groups.map(([title, ...at], i) => ({ key: `g${i + 1}`, title, items: at.map((n) => `e${String(n).padStart(2, '0')}`) })),
    },
    topics: extra.topics.map(([text, verses, also], i) => ({ key: `t${String(i + 1).padStart(2, '0')}`, text, verses: verses.map((n) => 1001000 + n),
      why: Object.fromEntries(verses.map((n) => [1001000 + n, `Verse ${n} of the tale bears on it.`])), also: (also ?? []).map((n) => 1001000 + n),
      wrong: Array.from({ length: to - from + 1 }, (_, k) => from + k).filter((n) => !verses.includes(n) && !(also ?? []).includes(n)).map((n) => 1001000 + n) })),
    slips: Object.fromEntries(Object.entries(extra.slips ?? {}).map(([n, t]) => [1001000 + Number(n), t])),
    questions: questions.map((q, i) => (q.kind === 'match'
      ? { id: `m${String(questions.slice(0, i + 1).filter((x) => x.kind === 'match').length).padStart(2, '0')}`, ...q }
      : { id: `q${String(i + 1).padStart(3, '0')}`, kind: 'choice', ...q })),
  };
}

const a = section('a', 'The lantern keeper', 'An invented tale of a keeper who lights lanterns along a river path.', [1, 6], [
  { key: 'order', stage: 'outline' },
  { key: 'lantern-path', stage: 'know', title: 'The jars and the bread', range: [r(1, 3)] },
  { key: 'river-night', stage: 'know', title: 'The hill and the harbor', range: [r(4, 6)] },
  { key: 'verses', stage: 'verses', was: ['keys'] },
  { key: 'check', stage: 'check' },
], [
  [1, 'Mira fills the oil jars'], [2, 'Tomas carries bread to the bridge'], [3, 'A call for more oil'],
  [4, 'Perrin climbs the hill with a lamp'], [5, 'Ola ties up the boat'], [6, 'Mira lights the first lantern'],
], [
  { step: 'lantern-path', tier: 1, verses: [v(1)], ask: 'What did Mira fill before the night began?', right: 'The oil jars', wrong: ['The bread baskets', 'The water barrels', 'The lamp cases'], typed: ['oil jars', 'the oil jars'], why: 'Mira filled the oil jars first.' },
  { step: 'river-night', tier: 2, verses: [v(4)], ask: 'Why did Perrin carry a lamp up the hill?', right: 'To light the way', wrong: ['To warm the sailors', 'To signal the boat', 'To call the baker'], why: 'The lamp lit the path up the hill.' },
  { step: 'check', tier: 2, verses: [r(1, 2)], ask: 'Who brought something to the bridge?', right: 'The baker', wrong: ['The sailor', 'The singer', 'The keeper'], why: 'Tomas the baker carried bread there.' },
  { step: 'lantern-path', kind: 'match', tier: 1, verses: [r(1, 4)], pairs: [['Mira', 'Fills the oil jars'], ['Tomas', 'Carries bread'], ['Perrin', 'Climbs the hill']], why: 'Each one has a task.' },
], {
  groups: [['The jars and the bread', 1, 2], ['The hill', 3, 4], ['The boat and the lantern', 5, 6]],
  people: { mira: 'Mira' }, quotes: [{ key: 's1001003', verse: 1001003, speaker: 'mira', whole: true }],
  topics: [['Mira begins her work', [1]], ['An errand for the baker', [2]], ['A request for more', [3]], ['Climbing the hill', [4]], ['Tying up for the night', [5], []]],
  slips: { 5: 'Ola the sailor | tied the boat | at Tarn Harbor | and waited there | while the tide rose | under the bridge lights' },
});

const b = section('b', 'The harbor at dawn', 'An invented tale of a crew that sails out with the tide.', [7, 12], [
  { key: 'harbor-morning', stage: 'know', recipe: 'whole', title: 'The harbor at dawn', range: [r(7, 12)] },
  { key: 'harbor-keys', stage: 'verses' },
  { key: 'check', stage: 'check' },
], [
  [7, 'Tomas lights the second lantern'], [8, 'Perrin sings on the hill'], [9, 'Ola raises the sails'],
  [10, 'Mira pours oil into the lamps'], [11, 'The baker and the singer rest'], [12, 'Everyone gathers on the hill'],
], [
  { step: 'harbor-morning', tier: 1, verses: [v(9)], ask: 'What did Ola do at the harbor?', right: 'Raised the sails', wrong: ['Hauled the nets', 'Mended the pier', 'Rang the bell'], why: 'Ola raised the sails.' },
  { step: 'harbor-morning', tier: 2, verses: [v(11)], ask: 'What did the baker and the singer do together?', right: 'They rested', wrong: ['They sang', 'They baked', 'They sailed'], why: 'Both rested beside the river.', explain: true },
  { step: 'check', tier: 3, verses: [r(10, 12)], ask: 'Where did the night end?', right: 'On the hill', wrong: ['At the harbor', 'At the bridge', 'By the river'], why: 'Everyone gathered on the hill.' },
], {
  groups: [['The second lantern', 1, 2], ['The sails', 3, 4], ['The night ends', 5, 6]],
  topics: [['Tomas takes a turn', [7]], ['A song on the hill', [8]], ['The boat sets out', [9]], ['Pouring for the night', [10]], ['The night ends', [12]]],
  slips: { 9: 'Ola raised the sails | at Tarn Harbor | and the boat | slipped away | from the pier | toward the open water | at dawn' },
});

const entry = (key, type, group, name, forms, verses, more = {}) => ({ key, type, group, name, ...more, forms, verses: verses.map((n) => 1001000 + n) });
const catalog = {
  format: 'explore-catalog/1', badge: 'kth.fixture', lang: 'en',
  entries: [
    entry('mira', 'person', 'Lantern people', 'Mira', { KJV: ['Mira'], BSB: ['Mira'] }, [1, 6, 10]),
    entry('tomas', 'person', 'Lantern people', 'Tomas', { KJV: ['Tomas'], BSB: ['Tomas'] }, [2, 7]),
    entry('perrin', 'person', 'Lantern people', 'Perrin', { KJV: ['Perrin'], BSB: ['Perrin'] }, [4, 8]),
    entry('ola', 'person', 'Lantern people', 'Ola', { KJV: ['Ola'], BSB: ['Ola'] }, [5, 9]),
    entry('lune', 'place', 'Places', 'Lune', { KJV: ['Lune'], BSB: ['Lune'] }, [1, 11]),
    entry('ashford', 'place', 'Places', 'Ashford', { KJV: ['Ashford'], BSB: ['Ashford'] }, [2]),
    entry('gull', 'place', 'Places', 'Gull Hill', { KJV: ['Gull Hill'], BSB: ['Gull Hill'] }, [4, 8, 12]),
    entry('tarn', 'place', 'Places', 'Tarn Harbor', { KJV: ['Tarn Harbor'], BSB: ['Tarn Harbor'] }, [5, 9]),
  ],
  numbers: [{ key: 'n-7', type: 'number', group: 'count', value: 7, verses: [1001010] }],
  quotes: [{ key: 's1001003', verse: 1001003, speaker: 'mira', text: { KJV: 'Bring the oil jars here now', BSB: 'Bring the jars of oil here at once' } }],
};

const badges = {
  format: 'explore-badges/2',
  blankBibles: { en: 'KJV' },
  badges: [{
    key: 'kth.fixture', version: 1, books: [1], title: { en: 'Fixture tour' }, difficulty: 'easy', art: 'fixture', slips: { single: 12, words: 4 },
    groups: [{ key: 'g1', title: { en: 'Group one' } }],
    levels: [
      { level: 1, electives: 1, stages: [
        { minutes: 6, mix: 'sections', help: 'tap', needsReviews: 1, gapDays: 0 },
        { minutes: 8, mix: 'mixed', help: 'more', needsReviews: 2, gapDays: 2 },
        { minutes: 10, mix: 'book', help: 'none', needsReviews: 3, gapDays: 2 },
      ] },
      { level: 2, electives: 1, emblem: { art: 'star-silver', x: 40, y: 82 }, stages: [{ stage: 4, minutes: 8, mix: 'star', help: 'none', needsReviews: 3, gapDays: 0 }] },
    ],
    sections: [
      { key: 'a', group: 'g1', required: true, minutes: 25, steps: 5, reviewMinutes: 5, passages: [r(1, 6)] },
      { key: 'b', group: 'g1', required: false, minutes: 25, steps: 3, reviewMinutes: 5, passages: [r(7, 12)], after: [{ section: 'a', locked: false }] },
    ],
  }],
};

const out = process.argv[2] ?? join(here, 'synthetic');
mkdirSync(join(out, 'sections'), { recursive: true });
mkdirSync(join(out, 'catalogs'), { recursive: true });
mkdirSync(join(out, 'blanks'), { recursive: true });
const put = (file, data) => writeFileSync(join(out, file), `${JSON.stringify(data, null, 2)}\n`);
put('badges.json', badges);
put('sections/fixture.a.json', a);
put('sections/fixture.b.json', b);
put('catalogs/fixture.json', catalog);
writeFileSync(join(out, 'blanks', 'fixture.a.txt'), blanksFile([1, 6]));
writeFileSync(join(out, 'blanks', 'fixture.b.txt'), blanksFile([7, 12]));
