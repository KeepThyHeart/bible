import { getLocalizedReferenceParser, normalizeSpacedReference } from './localizedReferenceParser';

/**
 * Determines whether user input looks like a Bible reference.
 *
 * Two-gate check:
 *  1. The input must contain at least one digit (avoids bare book names
 *     like "acts" being treated as references).
 *  2. The existing `ReferenceParser.isReference()` must accept it.
 */
export class ReferenceClassifier {
  looksLikeReference(input: string): boolean {
    if (!/\p{Nd}/u.test(input)) return false; // any script's digits: "يوحنا ٣:١٦"
    return getLocalizedReferenceParser().isReference(normalizeSpacedReference(input));
  }
}
