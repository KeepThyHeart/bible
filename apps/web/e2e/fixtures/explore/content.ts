/**
 * The content of the synthetic "John tour (test)" badge of the e2e data directory, in the stepped format the module
 * builder reads (`scripts/explore/build-explore.mjs`: badges.json, sections/ and catalogs/). It lies over John 1-4, the
 * chapters the committed Bible fixture holds; the lines of the lists are invented plain words, not Bible text. The
 * catalog is empty (no names, no forms), so only the makers that need none are used; no blanks files, so blanks are picked from the open version, and no topics or hand-made slips. Built with `--skip-make-check`.
 */
type Range = [number, number];

interface SectionSpec {
  key: string;
  group: string;
  required: boolean;
  title: string;
  summary: string;
  passage: Range;
  /** `[key, title, range]` of each "know" step, covering the passage. */
  know: Array<[string, string, Range]>;
  /** `[line, verse]` of each list line, in verse order. */
  lines: Array<[string, number]>;
  keyVerses: number[];
}

const SPECS: SectionSpec[] = [
  {
    key: 'overview', group: 'overview', required: true, title: 'Overview of John', summary: 'A walk through the first four chapters of John.', passage: [43001001, 43004999],
    know: [['one', 'The Word and the first disciples', [43001001, 43001999]], ['two', 'Cana and the temple', [43002001, 43002999]], ['three', 'Born again', [43003001, 43003999]], ['four', 'The woman at the well', [43004001, 43004999]]],
    lines: [['The Word is with God', 43001001], ['The Word becomes flesh', 43001014], ['Water becomes wine', 43002009], ['A visitor comes by night', 43003002], ['God loves the world', 43003016], ['A woman meets a stranger', 43004007]],
    keyVerses: [43001001, 43001014, 43003016],
  },
  {
    key: 'word', group: 'early', required: false, title: 'The Word', summary: 'The Word was with God and lived among people.', passage: [43001001, 43001018],
    know: [['a', 'In the beginning', [43001001, 43001009]], ['b', 'The Word among us', [43001010, 43001018]]],
    lines: [['The Word is with God', 43001001], ['Life and light', 43001004], ['A witness is sent', 43001006], ['The light is not received', 43001010], ['Some receive him', 43001012], ['The Word lives among us', 43001014]],
    keyVerses: [43001001, 43001012, 43001014],
  },
  {
    key: 'disciples', group: 'early', required: false, title: 'First disciples', summary: 'Jesus gathers the first followers.', passage: [43001035, 43001051],
    know: [['a', 'Two follow Jesus', [43001035, 43001042]], ['b', 'Philip and Nathanael', [43001043, 43001051]]],
    lines: [['Two disciples follow', 43001037], ['Andrew finds his brother', 43001041], ['Jesus calls Philip', 43001043], ['Philip finds a friend', 43001045], ['The friend is doubtful', 43001046], ['The friend believes', 43001049]],
    keyVerses: [43001041, 43001045, 43001049],
  },
  {
    key: 'born-again', group: 'later', required: false, title: 'Born again', summary: 'A visit by night and a promise.', passage: [43003001, 43003021],
    know: [['a', 'A visit by night', [43003001, 43003008]], ['b', 'God so loved the world', [43003009, 43003021]]],
    lines: [['A teacher comes by night', 43003002], ['Born from above', 43003003], ['Wind and spirit', 43003008], ['A serpent in the desert', 43003014], ['God loved the world', 43003016], ['Light and darkness', 43003019]],
    keyVerses: [43003003, 43003016, 43003017],
  },
  {
    key: 'well', group: 'later', required: false, title: 'The woman at the well', summary: 'A meeting at a well in Samaria.', passage: [43004001, 43004026],
    know: [['a', 'Jesus at the well', [43004001, 43004014]], ['b', 'True worship', [43004015, 43004026]]],
    lines: [['Jesus rests at the well', 43004006], ['A woman comes to draw', 43004007], ['Living water is offered', 43004010], ['Water that never runs dry', 43004014], ['Worship in spirit and truth', 43004024], ['The Messiah is speaking', 43004026]],
    keyVerses: [43004010, 43004014, 43004024],
  },
];

const stage = (minutes: number, mix: string, help: string, needsReviews: number) => ({ minutes, mix, help, needsReviews, gapDays: 0 });

/** `{ badges, sections: [[file, data]], catalog }`, ready to be written as JSON files. */
export function exploreFixtureContent() {
  const sections = SPECS.map((s) => {
    const steps = [
      ...s.know.map(([key, title, range]) => ({ key, stage: 'know', title, range: [range] })),
      { key: 'order', stage: 'understand', recipe: 'order' },
      { key: 'keys', stage: 'verses', recipe: 'help' },
      { key: 'check', stage: 'check' },
    ];
    return {
      meta: { key: s.key, group: s.group, required: s.required, minutes: steps.length * 5, steps: steps.length, reviewMinutes: 5, passages: [s.passage] },
      file: `kth.e2e.${s.key}.json`.replace('kth.', ''),
      data: {
        format: 'explore-section/4', badge: 'kth.e2e', section: s.key, lang: 'en', revision: 1, title: s.title, summary: s.summary,
        passages: [s.passage], keyVerses: s.keyVerses.map((v) => [v, v]), noBlank: [], connected: [], people: {}, quotes: [], steps, topics: [], slips: {},
        list: { type: 'events', items: s.lines.map(([text, v], i) => ({ key: `e${String(i + 1).padStart(2, '0')}`, text, verses: [v, v] })) },
        questions: [],
      },
    };
  });
  const badges = {
    format: 'explore-badges/2',
    badges: [{
      key: 'kth.e2e', version: 1, books: [43], title: { en: 'John tour (test)' }, art: 'e2e',
      groups: [{ key: 'overview', title: { en: 'Overview' } }, { key: 'early', title: { en: 'Early chapters' } }, { key: 'later', title: { en: 'Later chapters' } }],
      levels: [
        { level: 1, electives: 2, groupMinimums: { early: 1, later: 1 }, stages: [stage(5, 'sections', 'tap', 1), stage(5, 'mixed', 'more', 2), stage(5, 'book', 'none', 3)] },
        { level: 2, electives: 4, stages: [stage(5, 'star', 'none', 3)] },
      ],
      sections: sections.map((s) => s.meta),
    }],
  };
  return { badges, sections: sections.map((s) => ({ file: s.file, data: s.data })), catalog: { format: 'explore-catalog/1', badge: 'kth.e2e', lang: 'en', entries: [], numbers: [], quotes: [] } };
}
