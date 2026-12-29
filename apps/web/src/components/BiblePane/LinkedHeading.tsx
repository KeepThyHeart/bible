import { useMemo } from 'preact/hooks';
import { processCommentaryLinks } from '../../../../../packages/core/src/Services/CommentaryLinkProcessor';
import { useVersePopup } from '../../hooks/useVersePopup';
import { peekShellContext } from '../../host/appHost';
import { sanitizeHtml } from '../../utils/sanitize';

/**
 * Bible references in translators' headings and chapter prefaces ("(Genesis 22:1-10;
 * Romans 5:6-11)") as links, with the click, hover preview and Ctrl-click of the
 * reference links in commentary. Only references that name a book are linked.
 * The displayed text is unchanged; copying it gives plain text.
 */

/** The linked HTML for `html` (plain text or markup), or null when it holds no reference. */
export function linkReferencesInHeading(html: string): string | null {
  if (!/\d\s*:\s*\d/.test(html)) return null;
  const linked = processCommentaryLinks(html, { bookNumber: 0, chapter: 1, romanNumerals: false });
  return linked.includes('scripture-link') ? sanitizeHtml(linked) : null;
}

export function LinkedHeading({ linkedHtml, class: className, as = 'div' }: {
  linkedHtml: string;
  class?: string;
  as?: 'div' | 'span';
}) {
  const { containerProps, popupJsx } = useVersePopup(peekShellContext()?.providers.bible);
  const inner = useMemo(() => ({ __html: linkedHtml }), [linkedHtml]);
  const Tag = as;
  return (
    <>
      <Tag class={`heading-ref-links ${className ?? ''}`.trim()} {...containerProps} dangerouslySetInnerHTML={inner} />
      {popupJsx}
    </>
  );
}
