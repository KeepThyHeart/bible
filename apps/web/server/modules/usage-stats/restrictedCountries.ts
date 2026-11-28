/**
 * Countries where being identifiable as a Christian-app user can be dangerous.
 * Usage stats for these are recorded at country level only: never region or city.
 *
 * Source: Open Doors World Watch List, top 50 (2025 edition), ISO 3166-1 alpha-2.
 * To update: take the top 50 of the newest edition at opendoors.org/en-US/persecution/countries/
 * and replace the list below (lean towards including borderline entries).
 * Operators do not have to edit this file: `usageStats.restrictedCountries` in the site config
 * replaces the list, and `usageStats.extraRestrictedCountries` adds to it.
 */
export const DEFAULT_RESTRICTED_COUNTRIES: readonly string[] = [
  'KP', 'SO', 'YE', 'LY', 'SD', 'ER', 'NG', 'PK', 'IR', 'AF',
  'IN', 'SA', 'MM', 'SY', 'ML', 'BF', 'IQ', 'DZ', 'CN', 'MR',
  'NE', 'CU', 'MV', 'MA', 'NI', 'BD', 'ET', 'MZ', 'TN', 'UZ',
  'TM', 'LA', 'EG', 'VN', 'JO', 'LK', 'TJ', 'KW', 'CO', 'CM',
  'TR', 'BT', 'KZ', 'BN', 'QA', 'AZ', 'OM', 'AE', 'KE', 'CD',
];
