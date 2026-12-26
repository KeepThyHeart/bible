-- Explore Module Database Schema (final design, 2026-12-26)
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
    review_questions INTEGER,                       -- At least this many review questions when included
    review_pass      INTEGER,                       -- ...and at least this many of them right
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
                                                    -- 'no_blank' poor for blanks (genealogies, lists)
    sort_order  INTEGER NOT NULL,
    verse_start INTEGER NOT NULL,
    verse_end   INTEGER NOT NULL,
    PRIMARY KEY (badge_key, section_key, role, sort_order),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key),
    CHECK (verse_end >= verse_start AND verse_end / 1000000 = verse_start / 1000000)
);

CREATE TABLE explore_point (                        -- For "put in order" and the infographic's path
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

CREATE TABLE explore_quote (                        -- For "who said it"
    badge_key   TEXT NOT NULL,
    section_key TEXT NOT NULL,
    quote_key   TEXT NOT NULL,
    verse_id    INTEGER NOT NULL,
    speaker_key TEXT NOT NULL,                      -- 'cain'; named by explore_string scope 'person'
    PRIMARY KEY (badge_key, section_key, quote_key),
    FOREIGN KEY (badge_key, section_key) REFERENCES explore_section(badge_key, section_key)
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
    scope     TEXT NOT NULL,                        -- 'badge' | 'group' | 'section' | 'point' | 'level' | 'person'
    item      TEXT NOT NULL DEFAULT '',             -- '' | group_key | section_key | 'section_key/point_key'
                                                    -- | level | speaker_key
    field     TEXT NOT NULL,                        -- 'title' | 'summary'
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
--   * every explore_string item, art_key and emblem_art_key names something that exists; a badge's picture has both sizes, an emblem's has 160

-- @include ../shared/schema_version.sql
INSERT INTO schema_version (version_number, notes)
VALUES ('0.1.0', 'Initial release.');
