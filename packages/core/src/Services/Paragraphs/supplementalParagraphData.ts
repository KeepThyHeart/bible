/**
 * Hand-made paragraph breaks for Proverbs 10-31 (task 0286). NOT generated: regenerating
 * `sharedParagraphData.ts` from the World English Bible does not touch this file.
 *
 * Why: the WEB marks almost no paragraphs in Proverbs 10-21, 26, 28 and 29 (it prints the sayings as
 * poetry lines), and the KJV module marks none after chapter 9 (apart from 31:10), so those chapters read as
 * one block. A chapter listed here REPLACES the WEB breaks for that chapter (22-25, 27, 30 and 31
 * were reviewed and kept where the WEB had them).
 *
 * Source: original editorial division by this project, made by reading the KJV text (public domain); no
 * translation's paragraphing was copied. Rule: a new paragraph where the subject changes; related
 * sayings (antithetical pairs, shared catchword, numerical sayings such as 30:15-16, 18-20, 21-23, 24-28,
 * 29-31, acrostic stanzas) stay together; roughly 3-8 verses a paragraph, never a break at every verse;
 * headings always break (22:17, 24:23, 25:1-2, 30:1-2, 31:1-2). Chapter 26: fools 1-12, the sluggard
 * 13-16, meddling 17-19, talebearers 20-22, deceitful hatred 23-28. A translation's own breaks still win
 * (see `paragraphBreaks.ts`, `auto`).
 *
 * Format: same as `sharedParagraphData.ts`.
 */
export const SUPPLEMENTAL_PARAGRAPH_DATA =
  '20.10:6,12,15,18,22,27,31;' +
  '20.11:4,9,15,20,24,27;' +
  '20.12:4,8,12,15,20,24;' +
  '20.13:4,7,12,15,20;' +
  '20.14:4,8,13,19,25,28,32;' +
  '20.15:5,8,12,16,22,29;' +
  '20.16:10,16,20,25,31;' +
  '20.17:6,10,15,21,26;' +
  '20.18:4,9,13,18,22;' +
  '20.19:10,15,20,24;' +
  '20.20:4,8,13,18,22,26;' +
  '20.21:5,9,13,17,22,27;' +
  '20.22:6,10,13,17,22,24,26,28,29;' +
  '20.23:4,6,9,10,12,15,19,22,26,29;' +
  '20.24:3,7,10,13,15,17,19,21,23,27,28,30;' +
  '20.25:2,6,8,11,16,21,23;' +
  '20.26:13,17,20,23;' +
  '20.27:3,7,11,14,17,23;' +
  '20.28:6,12,17,23;' +
  '20.29:5,12,15,18,23;' +
  '20.30:2,5,7,10,11,15,17,18,21,24,29,32;' +
  '20.31:2,4,8,10,13,19,25,28;';
