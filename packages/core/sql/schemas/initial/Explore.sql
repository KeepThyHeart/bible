-- Explore Module Database Schema (final design, 2026-12-26; blanks, slips and topics 2026-12-30)
-- Database: explore_[abbreviation].db
-- Purpose: Guided tours that earn badges ("patches"), for the Explore app.
--          One module may hold several badges.
--
-- Text first (normative): a tour plays from structure and verse references alone. Every written word is an optional
-- explore_string row. A reader uses the UI language, then its base language, then no written text; it never
-- substitutes another language. Every badge needs a name and has no reference to fall back to, so the reader derives
-- it from explore_badge.books (localized book names) when there is no title.
--
-- Keys (normative): badge_key, section_key, activity_key, group_key, point_key and level are stored in or matched
-- against the user's progress. Never rename one, and never reuse a retired one for something else.
--
-- Open sets (normative): `kind`, `role`, `difficulty` have no CHECK. A reader skips an activity whose kind it does not
-- know, and a section is then finished by its other activities. A section with no known activity shows
-- "Needs a newer version of the app" and cannot be opened.
--
-- Verse ids are book * 1_000_000 + chapter * 1_000 + verse, KJV-numbered, ranges inclusive at both ends; verse 999
-- means the end of the chapter. A range stays inside one book. Ranges may overlap and need not be in book order.

PRAGMA foreign_keys = ON;

-- module_info.module_type = 'explore', format = 'explore-module'.
-- @include ../shared/module_info.sql
-- @include ../shared/compression_dictionary.sql
-- @include ../shared/data_source.sql

CREATE TABLE explore_art (                          -- Rendered pictures. Contain no words. The SVG master is not shipped.
    art_key  TEXT NOT NULL,                         -- 'genesis', 'star-silver'
    size     INTEGER NOT NULL CHECK (size > 0),     -- Width = height in pixels: 720 and 160
    mime     TEXT NOT NULL,                         -- 'image/webp' | 'image/png', transparent background
    data     BLOB NOT NULL,
    PRIMARY KEY (art_key, size)
);

CREATE TABLE explore_badge (
    badge_key        TEXT PRIMARY KEY,              -- 'kth.genesis'
    version          INTEGER NOT NULL CHECK (version > 0), -- Raised when sections, levels or rules change
    sort_order       INTEGER NOT NULL DEFAULT 0,
    books            TEXT NOT NULL,                 -- JSON array of book numbers, in order: [1] or [9,10,11]
    difficulty       TEXT,                          -- Advisory only: 'easy' | 'medium' | 'hard'; NULL = not shown
    art_key          TEXT NOT NULL,                 -- explore_art. Missing picture: a plain patch
    review_questions INTEGER NOT NULL DEFAULT 10 CHECK (review_questions > 0),
    review_pass      INTEGER NOT NULL DEFAULT 8,    -- Right on the first try
    review_status    TEXT NOT NULL DEFAULT 'unreviewed', -- 'unreviewed' | 'approved' (editorial, not the quiz)
    reviewed_by      TEXT,
    options          TEXT,                          -- JSON: {"slips":{"single":12,"words":4}} = how a verse is cut into slips; NULL = the app's default
    CHECK (review_pass BETWEEN 1 AND review_questions)
);

CREATE TABLE explore_requires (                     -- For a capstone; most badges have no rows
    badge_key    TEXT NOT NULL REFERENCES explore_badge(badge_key),
    requires_key TEXT NOT NULL,                     -- Any installed module's badge, so no foreign key
    PRIMARY KEY (badge_key, requires_key),
    CHECK (badge_key <> requires_key)
);

CREATE TABLE explore_group (                        -- Headings on the badge page
    badge_key  TEXT NOT NULL REFERENCES explore_badge(badge_key),
    group_key  TEXT NOT NULL,                       -- 'beginnings'
    sort_order INTEGER NOT NULL,
    PRIMARY KEY (badge_key, group_key)
);

CREATE TABLE explore_section (
    badge_key        TEXT NOT NULL REFERENCES explore_badge(badge_key),
    section_key      TEXT NOT NULL,                 -- 'flood'
    group_key        TEXT NOT NULL,
    sort_order       INTEGER NOT NULL,              -- The suggested order, across the whole badge
    required         INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0, 1)), -- 1 = needed for every level
    review_questions INTEGER,                       -- Old, no longer read
    review_pass      INTEGER,                       -- Old, no longer read
    minutes          INTEGER,                       -- Planned minutes for the whole section; NULL in a module without steps
    review_minutes   INTEGER,                       -- Planned minutes of each of the three section reviews
    revision         INTEGER NOT NULL DEFAULT 1,    -- Raised when the section's questions or list change
    list_type        TEXT,                          -- 'events' | 'thoughts': what the section's ordered list holds (explore_item); NULL = no list
    PRIMARY KEY (badge_key, section_key),
    FOREIGN KEY (badge_key, group_key) REFERENCES explore_group(badge_key, group_key),
    CHECK ((review_questions IS NULL) = (review_pass IS NULL)),
    CHECK (review_questions IS NULL OR (review_questions > 0 AND review_pass BETWEEN 0 AND review_questions))
);

CREATE TABLE explore_after (                        -- Suggested or required order between sections of one badge
    badge_key   TEXT NOT NULL,
    section_key TEXT NOT NULL,
    after_key   TEXT NOT NULL,
    locked      INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)), -- 0 = "Best after ...", 1 = cannot open before
    PRIMARY KEY (badge_key, section_key, after_key),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key),
    FOREIGN KEY (badge_key, after_key) REFERENCES explore_section(badge_key, section_key),
    CHECK (section_key <> after_key)
);

CREATE TABLE explore_range (
    badge_key   TEXT NOT NULL,
    section_key TEXT NOT NULL,
    role        TEXT NOT NULL,                      -- 'passage'  what the section covers (at least one)
                                                    -- 'reading'  suggested reading; none = the passages
                                                    -- 'key'      key verses, favored in activities and review
                                                    -- 'no_blank' no question is made from these verses (lists, near repeats, distressing verses)
                                                    -- 'no_place' the place question never shows these verses (other questions may), nor 'furthest'
                                                    -- 'no_order' never among the verses to put in order (near repeats, verses that look back)
                                                    -- 'connected' passages outside the section that a written question may show (their verses may carry blanks and slips)
    sort_order  INTEGER NOT NULL,
    verse_start INTEGER NOT NULL,
    verse_end   INTEGER NOT NULL,
    PRIMARY KEY (badge_key, section_key, role, sort_order),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key),
    CHECK (verse_end >= verse_start AND verse_end / 1000000 = verse_start / 1000000)
);

CREATE TABLE explore_item (                         -- The ordered list of a section: 6-24 events or thoughts, in verse order
    badge_key   TEXT NOT NULL,
    section_key TEXT NOT NULL,
    item_key    TEXT NOT NULL,                      -- 'e13'. Stored in progress: never renamed or reused
    sort_order  INTEGER NOT NULL,
    verse_start INTEGER NOT NULL,
    verse_end   INTEGER NOT NULL,
    unordered   INTEGER NOT NULL DEFAULT 0 CHECK (unordered IN (0, 1)), -- 1 = told out of its time: never compared in order questions
    part_key    TEXT,                               -- 'g1': the part of the outline it stands under (neighboring lines); NULL in a short list
    PRIMARY KEY (badge_key, section_key, item_key),
    UNIQUE (badge_key, section_key, sort_order),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key),
    CHECK (verse_end >= verse_start AND verse_end / 1000000 = verse_start / 1000000)
);                                                  -- The line's words: explore_string scope 'item', item 'section_key/item_key';
                                                    -- a part's title: scope 'part', item 'section_key/part_key'

CREATE TABLE explore_entry (                        -- The catalog of a badge: people, places, things and numbers, each with its verses
    badge_key TEXT NOT NULL REFERENCES explore_badge(badge_key),
    entry_key TEXT NOT NULL,                        -- 'abraham', 'n-150'
    type      TEXT NOT NULL,                        -- 'person' | 'place' | 'people' | 'thing' | 'number'
    group_key TEXT NOT NULL,                        -- Entries of one group serve as wrong choices for one another
    data      TEXT NOT NULL,                        -- JSON: also, same, kin, quiet; value for numbers
    verses    TEXT NOT NULL,                        -- JSON array of verse ids where it stands
    PRIMARY KEY (badge_key, entry_key)
);                                                  -- The entry's name: explore_string scope 'person', item entry_key

CREATE TABLE explore_entry_form (                   -- The words an entry has in one Bible version
    badge_key  TEXT NOT NULL,
    entry_key  TEXT NOT NULL,
    bible_uuid TEXT NOT NULL,                       -- module_info.module_uuid of the Bible
    forms      TEXT NOT NULL,                       -- JSON array of strings, most common first
    PRIMARY KEY (badge_key, entry_key, bible_uuid),
    FOREIGN KEY (badge_key, entry_key) REFERENCES explore_entry(badge_key, entry_key)
);

CREATE TABLE explore_point (                        -- For "put in order" and the infographic's path; filled from the list (an even choice of about 6)
    badge_key   TEXT NOT NULL,
    section_key TEXT NOT NULL,
    point_key   TEXT NOT NULL,                      -- 'ark'
    sort_order  INTEGER NOT NULL,                   -- The order in the text (or in time, for a story)
    verse_start INTEGER NOT NULL,                   -- Its words stand in when there is no label
    verse_end   INTEGER NOT NULL,
    PRIMARY KEY (badge_key, section_key, point_key),
    UNIQUE (badge_key, section_key, sort_order),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key),
    CHECK (verse_end >= verse_start AND verse_end / 1000000 = verse_start / 1000000)
);

CREATE TABLE explore_quote (                        -- For "who said it": a section's own quotes, and the badge's catalog quotes
    badge_key   TEXT NOT NULL,
    section_key TEXT NOT NULL,                      -- A section key, or '' for a catalog quote of the whole badge (no foreign key)
    quote_key   TEXT NOT NULL,
    verse_id    INTEGER NOT NULL,
    speaker_key TEXT NOT NULL,                      -- 'cain'; named by explore_string scope 'person'
    whole       INTEGER NOT NULL DEFAULT 0 CHECK (whole IN (0, 1)), -- 1 = the whole verse is spoken words: works in every version
    PRIMARY KEY (badge_key, section_key, quote_key)
);

-- The spoken words alone, per Bible version: the whole verse often names the speaker ("And Sarah said, ..."). A quote
-- is used only when it has a row for the version in use and the speaker has a name in the user's language.
CREATE TABLE explore_quote_text (
    badge_key    TEXT NOT NULL,
    section_key  TEXT NOT NULL,
    quote_key    TEXT NOT NULL,
    bible_uuid   TEXT NOT NULL,                     -- module_info.module_uuid of the Bible
    text         TEXT NOT NULL CHECK (text <> ''),
    PRIMARY KEY (badge_key, section_key, quote_key, bible_uuid),
    FOREIGN KEY (badge_key, section_key, quote_key) REFERENCES explore_quote(badge_key, section_key, quote_key)
);

CREATE TABLE explore_activity (
    badge_key    TEXT NOT NULL,
    section_key  TEXT NOT NULL,
    activity_key TEXT NOT NULL,                     -- 'order'; 'blanks-2' for a second of the same kind
    kind         TEXT NOT NULL,                     -- 'order' | 'blanks' | 'odd' | 'who_said' | ...
    sort_order   INTEGER NOT NULL,
    options      TEXT,                              -- JSON object, per kind, e.g. {"difficulty":"easy","count":3}
    PRIMARY KEY (badge_key, section_key, activity_key),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key)
);

CREATE TABLE explore_step (                         -- Round 2: a section is a list of steps of about 5 minutes
    badge_key  TEXT NOT NULL,
    section_key TEXT NOT NULL,
    step_key   TEXT NOT NULL,                       -- Stored in progress: never renamed or reused
    stage      TEXT NOT NULL,                       -- 'outline' | 'know' | 'connect' | 'verses' | 'check' ('understand': older modules)
    sort_order INTEGER NOT NULL,
    ranges     TEXT,                                -- JSON [[start,end],...]; NULL = the whole passage (every step that is not 'know')
    recipe     TEXT,                                -- 'whole' (know) = a short section whose one part starts with the order; NULL otherwise
                                                    -- (older modules: 'order' | 'closer' | 'names', 'help' | 'memory')
    was        TEXT,                                -- JSON ["begin","sky"]: keys of earlier steps this one took the place of (done when all were)
    PRIMARY KEY (badge_key, section_key, step_key),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key)
);

CREATE TABLE explore_question (                     -- Written questions: structure and verse references, no words
    badge_key    TEXT NOT NULL,
    section_key  TEXT NOT NULL,
    question_key TEXT NOT NULL,                     -- 'q001'. Stored in progress
    step_key     TEXT NOT NULL,
    kind         TEXT NOT NULL,                     -- open set; 'choice' and 'match' are written; 'sort' is a classification the app draws
                                                    -- questions from (question_key 'c01'); unknown kinds are skipped
    tier         INTEGER NOT NULL DEFAULT 1,
    sort_order   INTEGER NOT NULL,
    spare        INTEGER NOT NULL DEFAULT 0 CHECK (spare IN (0, 1)), -- 1 = asked in replays only
    data         TEXT NOT NULL,                     -- JSON without words: verses, show, answer, itemVerses, time; "explain":true = stop for the
                                                    -- `why` after a right answer too (rare; otherwise only a wrong answer stops)
    PRIMARY KEY (badge_key, section_key, question_key),
    FOREIGN KEY (badge_key, section_key, step_key) REFERENCES explore_step(badge_key, section_key, step_key)
);

CREATE TABLE explore_question_text (                -- The words of a written question, per language
    badge_key    TEXT NOT NULL,
    section_key  TEXT NOT NULL,
    question_key TEXT NOT NULL,
    lang         TEXT NOT NULL,                     -- BCP 47. A reader uses its language, then its base language, never another
    body         TEXT NOT NULL,                     -- JSON words only: ask, say, right, wrong, typed, items, pairs (match: 3-5 [left, right]), why; sort: bins and cards by key
    PRIMARY KEY (badge_key, section_key, question_key, lang),
    FOREIGN KEY (badge_key, section_key, question_key) REFERENCES explore_question(badge_key, section_key, question_key)
);

-- The official Bible version of a language: blanks and slips are asked from it, whatever version the reader has open.
-- The first row (lowest sort_order) of the reader's language, then of its base language, is used; none = the words are
-- picked from the open version.
CREATE TABLE explore_blank_bible (
    badge_key    TEXT NOT NULL REFERENCES explore_badge(badge_key),
    lang         TEXT NOT NULL,                     -- BCP 47: 'en'
    sort_order   INTEGER NOT NULL DEFAULT 0,
    bible_uuid   TEXT NOT NULL,                     -- module_info.module_uuid of the Bible
    abbreviation TEXT NOT NULL,                     -- 'KJV': the label of a question when the module list has none
    PRIMARY KEY (badge_key, lang, bible_uuid)
);

-- The words of a verse that may be hidden, in the official version's text (explore_blank_bible). A verse with no row,
-- or with no marks, is never asked as a blank.
CREATE TABLE explore_blank (
    badge_key    TEXT NOT NULL,
    section_key  TEXT NOT NULL,
    bible_uuid   TEXT NOT NULL,
    verse_id     INTEGER NOT NULL,
    marks        TEXT NOT NULL,                     -- JSON [[at, "word", weight], ...]: at = place of the word among the verse's words (split at
                                                    -- spaces, from 0); word = it without punctuation around; weight 3 = first choice, 2 = good, 1 = only
                                                    -- when much is hidden. A reader ignores a mark whose word is not at that place.
                                                    -- A fourth item "mf": first letters of other versions' words there, not offered with this gap
    slips        TEXT,                              -- JSON [at, ...]: hand-made cuts of a long key verse = the words that begin a new slip (the first
                                                    -- word is left out); NULL = cut by rule; [] = never cut
    PRIMARY KEY (badge_key, section_key, bible_uuid, verse_id),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key)
);

CREATE TABLE explore_topic (                        -- "Which verse has to do most closely with the following topic?"
    badge_key   TEXT NOT NULL,
    section_key TEXT NOT NULL,
    topic_key   TEXT NOT NULL,                      -- 't01'. Stored in progress: never renamed or reused
    sort_order  INTEGER NOT NULL,
    verses      TEXT NOT NULL,                      -- JSON [verse ids]: any of them may be the right answer
    also        TEXT NOT NULL DEFAULT '[]',         -- JSON [verse ids] that are not offered: they fit too, state it outright, or were not
                                                    -- read against the topic; never the answer, never a wrong choice
    PRIMARY KEY (badge_key, section_key, topic_key),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key)
);                                                  -- The topic's words: explore_string scope 'topic', item 'section_key/topic_key', field 'title';
                                                    -- how an answer verse bears on it: item 'section_key/topic_key/verse_id', field 'why'

CREATE TABLE explore_review_stage (                 -- Badge review stages (level 1) and star reviews (level 2 and up); data per badge
    badge_key     TEXT NOT NULL,
    level         INTEGER NOT NULL,
    stage         INTEGER NOT NULL,                 -- Stored in progress: never used again for another review (4 = the one patch review;
                                                    -- 1-3 were its three parts)
    minutes       INTEGER NOT NULL CHECK (minutes > 0),
    mix           TEXT NOT NULL,                    -- 'sections' | 'mixed' | 'book' | 'star'
    help          TEXT NOT NULL,                    -- 'tap' | 'more' | 'none' (an older module may hold 'bank' | 'letters': read as tap | more)
    needs_reviews INTEGER NOT NULL DEFAULT 0,       -- Section reviews each section needs before this stage opens
    gap_days      INTEGER NOT NULL DEFAULT 0,       -- Days after the previous stage
    PRIMARY KEY (badge_key, level, stage),
    FOREIGN KEY (badge_key, level) REFERENCES explore_level(badge_key, level)
);

CREATE TABLE explore_level (                        -- 1 = the patch itself; 2 and up add an emblem (a star)
    badge_key        TEXT NOT NULL REFERENCES explore_badge(badge_key),
    level            INTEGER NOT NULL CHECK (level > 0),
    electives        INTEGER NOT NULL CHECK (electives >= 0), -- Finished sections needed besides the required ones
    review_questions INTEGER,                       -- Both NULL = the badge's
    review_pass      INTEGER,
    emblem_art_key   TEXT,                          -- explore_art; NULL for level 1
    emblem_x         REAL,                          -- Center of the emblem, percent of the patch's width and height
    emblem_y         REAL,
    PRIMARY KEY (badge_key, level),
    CHECK ((review_questions IS NULL) = (review_pass IS NULL)),
    CHECK (review_questions IS NULL OR (review_questions > 0 AND review_pass BETWEEN 1 AND review_questions)),
    CHECK ((emblem_art_key IS NULL) = (emblem_x IS NULL) AND (emblem_x IS NULL) = (emblem_y IS NULL))
);

CREATE TABLE explore_level_group (                  -- "At least 2 from each half"
    badge_key TEXT NOT NULL,
    level     INTEGER NOT NULL,
    group_key TEXT NOT NULL,
    minimum   INTEGER NOT NULL CHECK (minimum > 0), -- Electives from this group
    PRIMARY KEY (badge_key, level, group_key),
    FOREIGN KEY (badge_key, level) REFERENCES explore_level(badge_key, level),
    FOREIGN KEY (badge_key, group_key) REFERENCES explore_group(badge_key, group_key)
);

CREATE TABLE explore_string (
    badge_key TEXT NOT NULL REFERENCES explore_badge(badge_key),
    lang      TEXT NOT NULL,                        -- BCP 47: 'en', 'pt-BR'
    scope     TEXT NOT NULL,                        -- 'badge' | 'group' | 'section' | 'point' | 'level' | 'person' | 'step' | 'item' | 'part' | 'topic'
    item      TEXT NOT NULL DEFAULT '',             -- '' | group_key | section_key | 'section_key/point_key'
                                                    -- | level | entry_key (a catalog entry's name, a speaker included)
                                                    -- | 'section_key/step_key' (know steps only) | 'section_key/item_key'
                                                    -- | 'section_key/topic_key' | 'section_key/topic_key/verse_id' | 'section_key/part_key'
    field     TEXT NOT NULL,                        -- 'title' | 'summary' | 'why' (topics)
    text      TEXT NOT NULL CHECK (text <> ''),
    PRIMARY KEY (badge_key, lang, scope, item, field)
);

-- Checked by the module builder, which refuses the module (SQL cannot express these):
--   * every section has a 'passage' range and an activity; 'order' needs three or more points
--   * level numbers run 1, 2, 3...; `electives` never decreases, and no level asks for more than exist
--   * group minimums add up to no more than the level's `electives`, and each group has that many electives
--   * section review minimums fit inside the review, for the largest sections that could be drawn together
--   * review questions are enough to cover each required section once
--   * locked explore_after rows and explore_requires have no cycle
--   * a locked section never waits on one that would make a level unreachable
--   * every explore_quote_text is word for word in its verse and does not name the speaker
--   * every section keeps a playable activity when who_said is unavailable
--   * round 2: every section has steps (exactly one 'check', last) and written questions that name an existing step; badge stages run
--     1, 2, 3 with needs_reviews never falling (see scripts/explore/section-checks.mjs for the content rules)
--   * round 3: every section has a list (6 or more lines in verse order, inside the passage) and a know step covering the passage with
--     no gap or overlap; the catalog's entries have a form in every verse they name, `same` and `kin` name entries, quotes are word for
--     word; every section is made in KJV, BSB and ASV with two seeds, and a step that yields under 6 questions, or a question with fewer
--     than four different choices, refuses the module (scripts/explore/make-check.mjs)
--   * round 5: every section's blanks (blanks/<book>.<section>.txt) equal the KJV word for word without the brackets, each mark is one whole word
--     inside the passage or a connected range and none in a no_blank verse; hand-made slips equal the KJV word for word, 6-12 slips of 1-6 words
--     that never end in a preposition, article or conjunction; topics have unique keys, words, verses inside the passage and outside no_blank, no
--     verse in both lists, and no topic whose every eligible verse shares two content stems with its words; match questions have 3-5 pairs with
--     different lefts and rights; ordered list lines never share verses or hold one another's words; every section is also made with blanks and
--     the official version (fillBible), and a question of a removed kind is refused
--   * round 6: parts of a list are runs of neighboring lines with different titles; `was` names no present step; badge stages have rising numbers
--   * every explore_string item, art_key and emblem_art_key names something that exists; a badge's picture has both sizes, an emblem's has 160

-- @include ../shared/module_feature.sql
-- @include ../shared/schema_version.sql
INSERT INTO schema_version (version_number, notes)
VALUES ('0.4.0', 'Outlines with parts, steps that took the place of earlier ones; steps with recipes, written questions, ordered lists, catalogs, review stages, section sizes, best scores, official-version blanks and slips, topics, match questions and explain flags (Explore is unreleased: changed in place).');
