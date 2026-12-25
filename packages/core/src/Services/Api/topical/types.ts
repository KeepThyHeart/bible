/** Desktop-shaped topical DTOs (the web shapes are the provider DTOs in Providers/dto). */

export interface TopicAncestorDto {
  topic_id: number;
  name: string;
  verse_count: number;
}

/** `topical:getTopicsForVerse` row. */
export interface DesktopVerseTopic {
  topic_id: number | undefined;
  parent_topic_id: number | undefined;
  parent_name: string | undefined;
  ancestors: TopicAncestorDto[];
  name: string;
  description: string | undefined;
  source_abbreviation: string;
  source_name: string;
  verse_count: number;
}

/** `topical:getTopic` reply. */
export interface DesktopTopicDetail {
  topic: {
    topic_id: number | undefined;
    parent_topic_id: number | undefined;
    name: string;
    description: string | undefined;
    sort_order: number | undefined;
    metadata: unknown;
  };
  children: { topic_id: number | undefined; name: string; description: string | undefined; verse_count: number; child_count: number }[];
  parent_chain: { topic_id: number | undefined; name: string }[];
  verse_count: number;
  reference_count: number;
  direct_reference_count: number;
  source_abbreviation: string;
  source_name: string;
}

export interface DesktopTopicChild {
  topic_id: number | undefined;
  name: string;
  description: string | undefined;
  verse_count: number;
}

/** `topical:searchTopics` / `topical:browseTopics` row (`parent_path` only on search). */
export interface DesktopTopicRow {
  topic_id: number | undefined;
  parent_topic_id: number | undefined;
  name: string;
  description: string | undefined;
  parent_path?: string | undefined;
  source_abbreviation: string;
  source_name: string;
  verse_count: number;
  child_count: number;
}

export interface DesktopAlsoIn {
  topic_id: number | undefined;
  name: string;
  source_abbreviation: string;
  source_name: string;
  verse_count: number;
}
