/** Extract a brief English meaning from a Strong's definition string.
 *  Definitions typically have `:--meaning1, meaning2, ...` after the etymology. */
export function extractBriefMeaning(definition: string | undefined): string {
  if (!definition) return '';
  const idx = definition.indexOf(':--');
  if (idx === -1) return '';
  // Text after :-- up to the first comma, period or newline.
  const meanings = definition.substring(idx + 3).trim();
  const match = meanings.match(/^([^,.\n]+)/);
  return match ? match[1].trim() : '';
}

/** Dictionary names (as stored) for the two Strong's lexicons. */
export function strongsDictionaryFor(strongsNumber: string): 'strongshebrew' | 'strongsgreek' {
  return strongsNumber.startsWith('H') ? 'strongshebrew' : 'strongsgreek';
}

/** The key forms a Strong's entry may be stored under: G2316, 02316, 2316. */
export function strongsKeyForms(strongsNumber: string): string[] {
  const numPart = strongsNumber.replace(/^[GHA]/i, '');
  return [strongsNumber, numPart.padStart(5, '0'), numPart];
}
