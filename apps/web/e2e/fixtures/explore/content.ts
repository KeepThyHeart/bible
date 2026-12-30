/**
 * The content of the synthetic "John tour (test)" badge of the e2e data directory, in the stepped format the module
 * builder reads (`scripts/explore/build-explore.mjs`: badges.json, sections/ and catalogs/). It lies over John 1-4, the
 * chapters the committed Bible fixture holds; the lines of the lists are invented plain words, not Bible text. The
 * catalog is empty (no names, no forms), so only the makers that need none are used; blanks files, topics, hand-made slips and a match set for two sections (word, born-again; the KJV is the official version), so every question kind occurs; the other sections have none and pick blanks from the open version. Built with `--skip-make-check`.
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

/** Marked words (the official KJV, word for word) of the verses of two sections; the others are picked from the open version. */
const BLANKS: Record<string, string> = {
  word: [
    "43001001 In the [beginning+] was the [Word], and the [Word-] was with God, and the [Word+] was God.",
    "43001002 The [same+] was in the [beginning] with God.",
    "43001003 All [things+] were made by him; and [without] him was not any [thing-] made that was made.",
    "43001004 In him was [life+]; and the [life] was the [light-] of men.",
    "43001005 And the [light+] [shineth] in [darkness-]; and the [darkness+] [comprehended] it not.",
    "43001006 There was a man [sent+] from God, [whose] [name-] was [John+].",
    "43001009 That was the [true+] [Light], which [lighteth-] [every+] man that [cometh] into the [world-].",
    "43001010 He was in the [world+], and the [world] was made by him, and the [world-] [knew+] him not.",
    "43001011 He [came+] unto his own, and his own [received] him not.",
    "43001012 But as [many+] as [received] him, to them [gave-] he [power+] to [become] the [sons-] of God, [even+] to them that believe on his [name-]:",
    "43001013 Which were [born+], not of [blood], nor of the will of the [flesh-], nor of the will of man, but of God.",
    "43001014 And the [Word+] was made [flesh], and [dwelt-] [among+] us, (and we [beheld] his [glory-], the [glory+] as of the only [begotten-] of the Father,) [full] of grace and [truth+].",
    "43001015 John [bare+] [witness] of him, and [cried-], [saying+], This was he of whom I [spake], He that [cometh-] [after+] me is preferred [before-] me: for he was before me.",
    "43001016 And of his [fulness+] have all we [received], and [grace-] for [grace+].",
    "43001017 For the law was [given+] by [Moses], but [grace-] and [truth+] [came] by [Jesus-] [Christ+].",
    "43001018 No man hath [seen+] God at any [time]; the [only-] [begotten+] Son, which is in the [bosom] of the [Father-], he hath [declared+] him.",
  ].join("\n"),
  'born-again': [
    "43003001 There was a man of the [Pharisees+], [named] [Nicodemus-], a [ruler+] of the [Jews]:",
    "43003002 The [same+] [came] to [Jesus-] by [night+], and said unto him, [Rabbi], we [know-] that thou art a [teacher+] come from God: for no man can do [these-] miracles that thou [doest], except God be with him.",
    "43003003 Jesus [answered+] and said unto him, [Verily], [verily-], I say unto thee, [Except+] a man be [born] [again-], he [cannot+] see the kingdom of God.",
    "43003004 Nicodemus saith unto him, How can a man be [born+] when he is old? can he [enter] the [second-] [time+] into his [mother’s] [womb-], and be [born+]?",
    "43003005 Jesus [answered+], [Verily], [verily-], I say unto thee, [Except+] a man be [born] of [water-] and of the [Spirit+], he cannot [enter-] into the kingdom of God.",
    "43003006 That which is [born+] of the [flesh] is [flesh-]; and that which is [born+] of the [Spirit] is [spirit-].",
    "43003007 Marvel not that I said unto thee, Ye [must+] be [born] [again-].",
    "43003008 The [wind+] [bloweth] [where-] it [listeth+], and thou [hearest] the [sound-] [thereof+], but canst not [tell-] whence it [cometh], and whither it [goeth+]: so is every one that is [born-] of the Spirit.",
    "43003009 Nicodemus [answered+] and said unto him, How can [these] [things-] be?",
    "43003010 Jesus [answered+] and said unto him, Art thou a [master] of [Israel-], and [knowest+] not [these] [things-]?",
    "43003011 Verily, [verily+], I say unto thee, We [speak] that we do [know-], and [testify+] that we have [seen]; and ye [receive-] not our [witness+].",
    "43003012 If I have [told+] you [earthly] [things-], and ye [believe+] not, how shall ye [believe], if I [tell-] you of [heavenly+] things?",
    "43003013 And no man hath [ascended+] up to [heaven], but he that [came-] [down+] from [heaven], [even-] the Son of man which is in [heaven+].",
    "43003014 And as [Moses+] [lifted] up the [serpent-] in the [wilderness+], [even] so [must-] the Son of man be [lifted+] up:",
    "43003015 That [whosoever+] [believeth] in him [should-] not [perish+], but have [eternal] [life-].",
    "43003016 For God so [loved+] the [world], that he [gave-] his [only+] [begotten] Son, that [whosoever-] [believeth+] in him should not [perish-], but have everlasting [life].",
    "43003017 For God [sent+] not his Son into the [world] to [condemn-] the [world+]; but that the [world] [through-] him [might+] be saved.",
    "43003018 He that [believeth+] on him is not [condemned]: but he that [believeth-] not is [condemned+] [already], [because-] he hath not [believed+] in the name of the [only-] begotten Son of God.",
    "43003019 And this is the [condemnation+], that [light] is [come-] into the [world+], and men [loved] [darkness-] [rather+] than [light-], because [their] deeds were [evil+].",
    "43003020 For [every+] one that [doeth] [evil-] [hateth+] the [light], [neither-] [cometh+] to the light, [lest-] his deeds [should] be reproved.",
    "43003021 But he that [doeth+] [truth] [cometh-] to the [light+], that his [deeds] may be made [manifest-], that they are [wrought+] in God.",
  ].join("\n"),
};


/** Topics, hand-made slips and written questions of the two sections that have blanks. */
const TOPICS: Record<string, Array<{ key: string; text: string; verses: number[]; also: number[] }>> = {
  word: [
    { key: 't01', text: 'Before anything was made', verses: [43001001, 43001002], also: [43001003] },
    { key: 't02', text: 'A forerunner appears', verses: [43001006], also: [43001015] },
    { key: 't03', text: 'A better gift than the old law', verses: [43001017], also: [43001016] },
    { key: 't04', text: 'Some did not receive him', verses: [43001011], also: [43001010] },
  ],
  'born-again': [
    { key: 't01', text: 'A second birth is needed', verses: [43003003, 43003005], also: [43003007, 43003004] },
    { key: 't02', text: 'The gift of the Son', verses: [43003016, 43003017], also: [43003018, 43003015] },
    { key: 't03', text: 'A ruler comes secretly', verses: [43003002], also: [43003001, 43003009] },
    { key: 't04', text: 'Hard to see where it goes', verses: [43003008], also: [43003006] },
  ],
};

const SLIPS: Record<string, Record<string, string>> = {
  word: {
    '43001012': 'But as many as received him, | to them gave | he power to become | the sons of God, | even to them | that believe on his name:',
    '43001014': 'And the Word was made flesh, | and dwelt among us, | (and we beheld his glory, | the glory | as of the only begotten | of the Father,) | full of grace and truth.',
  },
  'born-again': {
    '43003003': 'Jesus answered and said unto him, | Verily, verily, | I say unto thee, | Except a man | be born again, | he cannot see | the kingdom of God.',
    '43003016': 'For God so loved | the world, | that he gave | his only begotten Son, | that whosoever believeth in him | should not perish, | but have everlasting life.',
    '43003017': 'For God sent not his Son | into the world | to condemn the world; | but that the world | through him | might be saved.',
  },
};

/** One "explain" question (stops after a right answer) and one match set, both in the Word section. */
const QUESTIONS: Record<string, unknown[]> = {
  word: [
    { id: 'q001', step: 'a', kind: 'choice', tier: 1, verses: [[43001006, 43001006]], ask: 'Who was sent from God?', right: 'John', wrong: ['Moses', 'Peter', 'Andrew'], why: 'John was sent to bear witness of the light.', explain: true },
    { id: 'm01', step: 'b', kind: 'match', tier: 1, verses: [[43001015, 43001017]], pairs: [['Moses', 'gave the law'], ['Jesus Christ', 'brought grace and truth'], ['John', 'bare witness of him']] },
  ],
};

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
        passages: [s.passage], keyVerses: s.keyVerses.map((v) => [v, v]), noBlank: [], connected: [], people: {}, quotes: [], steps, topics: TOPICS[s.key] ?? [], slips: SLIPS[s.key] ?? {},
        list: { type: 'events', items: s.lines.map(([text, v], i) => ({ key: `e${String(i + 1).padStart(2, '0')}`, text, verses: [v, v] })) },
        questions: QUESTIONS[s.key] ?? [],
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
  return { badges, blanks: Object.entries(BLANKS).map(([key, text]) => ({ file: `e2e.${key}.txt`, text: `${text}\n` })), sections: sections.map((s) => ({ file: s.file, data: s.data })), catalog: { format: 'explore-catalog/1', badge: 'kth.e2e', lang: 'en', entries: [], numbers: [], quotes: [] } };
}
