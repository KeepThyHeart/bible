/** Book genre for the 66-book Protestant canon (same table as `@bible/memory`'s `BOOK_GENRE`). */
export type BookGenre =
  | 'law' | 'history' | 'wisdom' | 'prophets' | 'gospels' | 'acts' | 'epistles' | 'apocalyptic';

const RANGES: ReadonlyArray<readonly [number, number, BookGenre]> = [
  [1, 5, 'law'], [6, 17, 'history'], [18, 22, 'wisdom'], [23, 39, 'prophets'],
  [40, 43, 'gospels'], [44, 44, 'acts'], [45, 65, 'epistles'], [66, 66, 'apocalyptic'],
];

export const BOOK_GENRE: Readonly<Record<number, BookGenre>> = (() => {
  const map: Record<number, BookGenre> = {};
  for (const [s, e, g] of RANGES) for (let b = s; b <= e; b++) map[b] = g;
  return map;
})();

/** Genres whose verses follow one another as a story or an argument (ordering exercises make sense). */
export function isSequentialGenre(book: number): boolean {
  const g = BOOK_GENRE[book];
  return g === 'law' || g === 'history' || g === 'gospels' || g === 'acts' || g === 'epistles' || g === 'prophets';
}
