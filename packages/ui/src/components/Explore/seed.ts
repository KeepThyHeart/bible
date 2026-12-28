import { Explore } from '@bible/core/browser';

/** A stable 32-bit seed from a question id (used when the page passes no `seed`). */
export function seedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function shuffledBy<T>(items: readonly T[], seed: number): T[] {
  return Explore.shuffled(items, Explore.mulberry32(seed));
}
