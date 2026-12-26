/** SQL for "this passage's list is not paused" (`p` is memory_passage). Shared by the store and status.ts so the badge SQL stays equal. */
export const NOT_PAUSED = 'p.collection_id NOT IN (SELECT id FROM memory_collection WHERE paused_at IS NOT NULL)';
