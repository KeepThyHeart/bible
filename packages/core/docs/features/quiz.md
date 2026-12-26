# Quiz (task 0074)

Questions about the text, asked over a passage: today's reading (once reading plans
exist), the chapter on screen, or a passage the user picks. Core holds the module
format, the repository, a pure engine and the progress stores; `@bible/ui` holds
`QuizPanel`; each app wraps it in its own pane.

| Layer | Where |
|---|---|
| Module schema | `sql/schemas/initial/Quiz.sql` (module type `quiz`, format `quiz-module`, files `quiz_*.db`) |
| Repository | `src/Data/Repositories/QuizRepository.ts` (`IQuizRepository`), factory key `quiz` |
| Engine, grading, types, ports, progress stores | `src/Quiz/` (in the `@bible/core/browser` barrel) |
| Shared UI | `packages/ui/src/components/Quiz/` (`QuizPanel`) |
| Desktop | IPC `quiz:*`, Quiz dock panel, commands `quiz.open` and `quiz.thisChapter` |
| Web | `GET /api/quiz`, `GET /api/quiz/questions`, Study-pane Quiz tab and phone sheet (flag `quiz`) |
| Module builder | Out of repo (bible-scripts): `build-quiz.js` builds a module from JSON question files plus unfoldingWord Translation Questions TSVs |

## Module format

One `quiz_question` row per question; its passages are `verse_link` rows
(`source_type = 'quiz_question'`, `link_type = 'primary_passage'` for the verses it is
chiefly about). Licence and credit of each source dataset are `data_source` rows, and a
question names its source in `source_id`. `module_info.metadata.textBasis` names the
translation the wording follows (the shipped questions follow the KJV).

`question_key` is the identity everywhere outside the file (progress, retries, sync):
stable across releases, never reused. Row ids are not stable.

### Extensibility

- `kind` (`recall`, `comprehension`, `application`) and `answer_mode`
  (`multiple_choice`, `short_answer`, `free_response`, `reflection`) are open sets with
  no CHECK. `effectiveAnswerMode()` maps anything unknown or incomplete to
  `free_response` (reveal the answer, grade yourself) when there is an answer, else to an
  ungraded `reflection`, so an old app never breaks on a new question type.
- `metadata` (JSON object) carries whatever a new type needs, on the question
  (`QuizQuestion.metadata`). Add fields; never repurpose one.
- Third-party quiz modules (e.g. a denomination's catechism quiz) are ordinary `quiz`
  modules; the engine merges every installed module and the launcher credits each. The
  core-shipped questions stay non-denominational.

## Engine

`QuizEngine(sources, store, { now?, adjudicator? })`:

- `buildQuiz(request)`: candidates from every source (merged by key, first source wins),
  stats from the store, then `selectQuestions` and a per-quiz shuffle of each
  multiple-choice question's choices. Deterministic for a given `seed`.
- `grade(question, response, choices)`: pure (`gradeResponse`).
- `recordGrade(grade, quizId)`: stores graded answers only (not reflection or skips).
- `finish(quiz, grades)`: score and missed list, stored as a session.
- `retry(quiz, keys)`: the same questions again, re-shuffled.

### Selection

1. Candidates overlap the scope and pass the kind and mode filters. A fixed difficulty
   keeps only that level; unrated questions count as medium (2).
2. Priority: missed (or partly right) in the last 30 days, then never seen, then seen
   (oldest first). Questions answered correctly in the last 14 days come only when too
   few others remain. Ties are broken by the seeded random number generator.
3. Round-robin over the scope's chapters, so a long reading is covered evenly.
4. Mixed difficulty aims at 2:2:1 easy:medium:hard; a level that runs out is filled from
   the next easier level, then from any.
5. At most one reflection question, last, in quizzes of three or more.
6. Graded questions are shown in the text's order.

This is a light rotation, not spaced repetition; memorisation belongs to the Bible Memory
extension.

Coverage (`getCoverage`) counts each question once, in the chapter of its primary
passage, while `getQuestions` also matches secondary passages; a quiz over a chapter may
therefore include a question chiefly about another chapter that also cites it.

### Grading

- Multiple choice: the chosen choice's `correct` flag (choices are tracked by object, so
  shuffling is safe).
- Short answer: `normalizeAnswer` (NFKC, no diacritics, lower case, no punctuation, no
  leading "the/a/an"), exact match against `accepted`, number words equal digits, and one
  edit (Damerau) allowed for answers longer than five characters. A miss can be
  overridden by the user ("I was right").
- Free response: the user reveals the model answer and picks Got it, Partly or Missed.
- Reflection: ungraded.
- Adjudicated (seam): the adjudicator's result and 0..1 score.

A question's progress is recorded once, when the user leaves it (Next, or End quiz), with
its final grade, so an "I was right" correction does not count twice.

## Progress

| Platform | Store |
|---|---|
| Desktop | `UserDataQuizProgressStore` over the user database: `user_data_item`, owner `app:quiz`, collection `item-stats` (one row per question key) and `sessions` (one per finished quiz, newest 200 kept). Backed up and, later, synced like any other item; no new table. |
| Web | `MemoryQuizProgressStore`: page session only. The web saves no personal content in the browser until web accounts exist (product decision), so it shows no history. |

## Ports and seams

- `IQuizQuestionSource` / `IQuizCatalogSource`: modules over IPC (desktop) or HTTP (web).
- `IReadingScopeProvider`: what "today's reading" is. Desktop's quiz pane builds it from the
  active reading plans (`ReadingPlanService.getTodayScope()`); web has no plans and answers
  null (`NO_READING_PLAN`). The launcher offers the option only when the module has questions
  for those passages.
- `IQuizAdjudicator` (seam only, not implemented): judges a free-text answer, e.g. by
  sending the question, the user's answer, the expected answer and the passage text to an
  LLM, returning correct/partly/incorrect and a 0..1 score. `QuizEngine.canAdjudicate()` /
  `adjudicate()` delegate to it when one is configured, and the verdict is graded with the
  `{ type: 'adjudicated', result, score, adjudicator }` response. The shared UI has no
  "Check my answer" button yet: the future change adds it to `QuizQuestionCard` when
  `engine.canAdjudicate(question)` is true. An implementation must ask the user's consent
  before sending their answer off the device.

## Dynamic question types (future)

Some quizzes are better generated than stored. The planned one is **missing word**: a
verse in the reader's default translation with one word blanked; the user types the word
(no choices). It works in any language with no authored data. Word choice is weighted by
frequency (rarer, more significant words more often, with some common ones mixed in).

It fits the model without schema changes:

- A generator is just another `IQuizQuestionSource` passed to `QuizEngine` alongside the
  module source. It builds questions for the requested passages at run time.
- Each question is a `short_answer` with `accepted: [word]` (plus spelling variants), the
  verse (with a blank) as the prompt, `origin: 'generator:missing-word'`, and
  `metadata: { generator: 'missing-word', translation, verseId, wordIndex }`.
- Keys must be deterministic so progress works: `gen:missing-word:<translation>:<verseId>:<wordIndex>`.
- The UI can later give it its own mode name (e.g. `cloze`) for a richer rendering;
  older apps fall back to `free_response` as described above.

It overlaps with Bible games and the Bible Memory extension; decide there whether it
ships in core or as an extension.

## Data

The pilot module (`quiz_mark.db`, built out of repo) holds KJV-worded questions for
Mark 1-4 (multiple choice, short answer, free response, reflection; draft, unreviewed)
and unfoldingWord® Translation Questions for Mark 5-16 (free response, CC BY-SA 4.0,
answers in ULT wording, marked `metadata.textBasis: 'ULT'` so the card says so;
questions that only make sense after the previous one are left out). The module is
CC BY-SA 4.0 because of the latter.

The web route caps one response at 2000 questions; a scope that large (a whole long book
once a whole-Bible module ships) is truncated.

## Practice (task 0284)

A second tab of the Quiz app, behind the flag `quizPractice` (requires `quiz`): endless practice to get to know a
whole book. Code: `src/Quiz/Practice/` (exported as the `QuizPractice` namespace from `@bible/core/browser`) and
`@bible/ui`'s `components/Quiz/Practice/` (`PracticePanel`). The engine runs in the renderer on both platforms; each
app supplies three ports (`PracticeTextPort`, `PracticeRecordPort`, `DeviceIdPort`).

- **Activities** (`activities.ts`): `order` (put in order: a slot of 3-4 cards out of order, or the whole of a
  short list, arranged with arrows or by dragging; a second mode, "order from the start" with a few next choices, is
  switched off by `ORDER_FROM_START_ENABLED` in `rules.ts`), `odd` (different passage: three verses from one passage, one from
  another at least `max(ODD_FLOOR[level], 2 x the three's largest nearest-neighbour gap)` verses away) and `blanks`
  (fill in the blanks from a word bank). Each runs at three **detail levels**: whole book, inside a passage, inside a
  verse. Constants in `rules.ts`.
- **Settings**: Auto (every activity at every level) or Manual (chosen activities and levels, at least one of each),
  plus the location (book and selected passages). `PracticeSession` cycles level x activity, broad first; there is no
  automatic stepping.
- **Progress**: a passage is complete when every activity that applies to it (`passageActivities`: "Different
  passage" needs two passages in the book and three verses in the passage) has been passed in it at any level (first
  try, without "Study this first"). The gap step passes only when the whole slot is right on the first Submit (a
  whole-book ordering then passes each slot card's passage); "order from the start" at book level passes each card
  picked right first time. Skips do not count. Stored in `user_data_item`, owner
  `app:practice`: collection `passed` (one row per book and device, unioned on read, so LWW sync never loses a pass)
  and `settings`. The device id is kept outside the synced store (desktop: local setting; web: `localStorage`
  `kth.practice.deviceId`).
- **Packs** are installable: a quiz module (schema 0.2.0) may carry `practice_pack`, `practice_section` (passages),
  `practice_part`, `practice_verse` (summary and key verses), `practice_well_known`, `practice_no_blanks` and `practice_string` (titles per language; a title shows
  only in the UI language or its base language). Packs are **text first**: strings are optional (the table may even be
  absent); a pack without any plays from its structure and verse references, the user's Bible supplying all text and
  the localized book names the titles. `IQuizRepository.getPracticePacks(lang)` reads them, desktop serves
  them over the quiz IPC (`practicePacks`) and web over `/api/quiz/practice-packs`. Pack sources and their builder
  live outside this repo (bible-scripts `quiz-packs/`, task 0285). Books without a pack use their chapters as
  passages (a one-chapter book: groups of about six verses) and paragraphs as parts.
- **Difficulty** (Easy / Medium / Hard, in the Question types pop-up, kept per practice book, default Medium) applies
  to Fill in the blanks. Packs may rate well-known verses (`practice_well_known`, fame 1-5) and mark ranges that make
  poor blanks (`practice_no_blanks`, e.g. genealogies). Easy blanks verses of fame 4-5, Medium fame 2+ and the
  curated verses (key verses; inside a passage also the parts' summary verses), Hard any verse, always within the
  question's passage. An empty set steps to the next wider one. Higher fame is weighted up, and recently blanked
  verses down. A no-blank verse is never blanked unless it is rated. The lists stand alone: a pack with only them
  attaches its ratings to the book (its chapters stay the passages, and progress keeps the book's own id).
- **Web, signed out**: an explicit exception to "web read-only until accounts", for practice progress only (passes,
  no answers): it is kept in the browser's user-data store with a notice that it can be lost. The notice asks the
  user to sign up only when the sign-up dialog can be opened (accounts on).
