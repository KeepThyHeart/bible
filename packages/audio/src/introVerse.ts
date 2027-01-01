import type { ChapterRef, OpenChapterOptions } from '@bible/core/browser';

/** The verse of this chapter that is announced with the chapter's name (`introAt`), or null. */
export function introVerse(ref: ChapterRef, opts: Pick<OpenChapterOptions, 'introAt'>): number | null {
  const at = opts.introAt;
  return at && at.book === ref.book && at.chapter === ref.chapter ? at.verse : null;
}
