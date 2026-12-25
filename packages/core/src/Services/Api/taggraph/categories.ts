import type { EntityCategory } from '../../../Data/Models/TagGraph/TagGraphEntity';
import { fail } from '../ServiceError';

/**
 * Allowlist of valid tag graph entity categories. Category values become SQLite
 * table names inside the repository, so anything not on this list must be
 * rejected before it reaches the repo.
 */
export const VALID_ENTITY_CATEGORIES: readonly EntityCategory[] = ['people', 'places', 'objects', 'themes'];

/** Narrow a string to an `EntityCategory`, or null when it is not on the allowlist. */
export function parseEntityCategory(value: unknown): EntityCategory | null {
  return typeof value === 'string' && (VALID_ENTITY_CATEGORIES as readonly string[]).includes(value)
    ? (value as EntityCategory)
    : null;
}

/**
 * Parse a comma-separated `categories` query value.
 * Returns undefined when nothing was supplied (repo defaults to all categories);
 * throws `invalid_input` when any supplied value is not a recognised category.
 */
export function parseEntityCategories(raw: unknown): EntityCategory[] | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') return failCategories();
  const parts = raw.split(',').map(p => p.trim()).filter(p => p.length > 0);
  if (parts.length === 0) return undefined;
  return validateEntityCategories(parts);
}

/** Validate an already-split category list. Throws `invalid_input` on any unknown value. */
export function validateEntityCategories(parts: readonly string[]): EntityCategory[] {
  const result: EntityCategory[] = [];
  for (const part of parts) {
    const cat = parseEntityCategory(part);
    if (cat === null) return failCategories();
    result.push(cat);
  }
  return result;
}

function failCategories(): never {
  return fail(
    'invalid_input',
    `Invalid categories: must be a comma-separated list of ${VALID_ENTITY_CATEGORIES.join(', ')}`,
  );
}
