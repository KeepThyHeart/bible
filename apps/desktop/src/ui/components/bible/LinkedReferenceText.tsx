import React, { useEffect, useMemo, useRef } from 'react';
import { VerseIdHelper } from '@bible/core';
import { processCommentaryLinks } from '../../utils/commentaryLinkProcessor';
import { sanitizeHtml } from '../../utils/sanitize';
import { useScriptureTooltip } from '../../hooks/useScriptureTooltip';
import VersePreviewTooltip from '../VersePreviewTooltip';
import { previewVerseInPrimary } from '../../stores/crossStoreBridge';
import { useBibleStore, DEFAULT_PANEL_ID } from '../../stores/useBibleStore';
import { useI18n } from '../../contexts/useI18n';

/**
 * Bible references in translators' headings and chapter prefaces ("(Genesis 22:1-10;
 * Romans 5:6-11)") as links, with the click, hover preview and Ctrl/Cmd-click of
 * the reference links in commentary. Only full references that name a book are
 * linked (no book context here). The displayed text is the same text; copying it
 * gives plain text.
 */

/** The linked HTML for `html` (plain text or markup), or null when it holds no reference. */
export function linkReferencesInHeading(html: string): string | null {
  if (!/\d\s*:\s*\d/.test(html)) return null; // cheap pre-check: no chapter:verse, nothing to link
  const linked = processCommentaryLinks(html, 0, { roman: false });
  return linked.includes('scripture-link') ? sanitizeHtml(linked) : null;
}

interface LinkedReferenceTextProps {
  /** The heading text or preface HTML. */
  html: string;
  /** The linked form from `linkReferencesInHeading`. */
  linkedHtml: string;
  className?: string;
  as?: 'div' | 'span';
}

export const LinkedReferenceText: React.FC<LinkedReferenceTextProps> = ({ linkedHtml, className = '', as = 'div' }) => {
  const { t } = useI18n();
  const ref = useRef<HTMLElement>(null);
  const { tooltipState, closeTooltip, tooltipMouseEnter } = useScriptureTooltip(ref, [linkedHtml]);

  // Ctrl/Cmd+click opens the reference in a new Bible panel (as in commentary); capture phase, before the hook's click.
  // A plain click on a link stays out of the verse row around it (which would select that verse).
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName !== 'A') return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const href = target.getAttribute('href');
      if (!href || !href.startsWith('#verse-')) return;
      const verseId = parseInt(href.replace('#verse-', '').split('-')[0], 10);
      if (isNaN(verseId)) return;
      e.preventDefault();
      e.stopPropagation();
      const parsed = VerseIdHelper.parse(verseId);
      const state = useBibleStore.getState(); // allow-getstate: event handler - imperative store access
      let panelId = DEFAULT_PANEL_ID;
      if (!state.panels.has(DEFAULT_PANEL_ID)) {
        const first = state.panels.keys().next().value;
        if (first) panelId = first;
      }
      void state.openPassageInNewPanel(parsed.bookNumber, parsed.chapter, parsed.verse, panelId);
    };
    // Bubble phase on this element: the hook's own handler (same element) still runs, the verse row around it does not.
    const keepOutOfRow = (e: MouseEvent) => { if ((e.target as HTMLElement).tagName === 'A') e.stopPropagation(); };
    element.addEventListener('click', onClick, true);
    element.addEventListener('click', keepOutOfRow);
    return () => {
      element.removeEventListener('click', onClick, true);
      element.removeEventListener('click', keepOutOfRow);
    };
  }, [linkedHtml]);

  const inner = useMemo(() => ({ __html: linkedHtml }), [linkedHtml]);
  const Tag = as as 'div';
  return (
    <>
      <Tag
        ref={ref as React.RefObject<HTMLDivElement>}
        className={`heading-ref-links ${className}`.trim()}
        data-testid="linked-reference-text"
        dangerouslySetInnerHTML={inner}
      />
      {tooltipState.visible && (
        <VersePreviewTooltip
          verseId={tooltipState.verseId}
          endVerseId={tooltipState.endVerseId}
          position={tooltipState.position}
          onClose={closeTooltip}
          onMouseEnter={tooltipMouseEnter}
          onGoToVerse={() => {
            const id = tooltipState.verseId;
            closeTooltip();
            previewVerseInPrimary(id);
          }}
          hint={t('versePreviewTooltip.hintClickCtrlClick')}
        />
      )}
    </>
  );
};
