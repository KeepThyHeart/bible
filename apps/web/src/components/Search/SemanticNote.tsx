import type { TFunction } from 'i18next';
import { RemoteSemantic, type Localizer } from '@bible/core/browser';
import { useTranslation } from 'react-i18next';
import { useLocalizer } from '../../hooks/useLocalizer';

/** The one-line note for a semantic result set, or null when there is nothing to say. */
export function semanticNoteText(
  meta: RemoteSemantic.SemanticMeta | undefined,
  t: TFunction,
  localizer: Localizer,
): string | null {
  const n = meta?.notice;
  if (!n) return null;
  switch (n.kind) {
    case 'declined': return t('remoteSemantic.note.declined');
    case 'degraded': return t('remoteSemantic.note.degraded');
    case 'unavailable': return t('remoteSemantic.note.unavailable');
    case 'rephrase': return t('remoteSemantic.note.rephrase');
    case 'paused': return t('remoteSemantic.note.paused');
    case 'quota': {
      if (!n.resetAtMs) return t('remoteSemantic.note.quotaNoTime');
      const time = localizer.formatDate(new Date(n.resetAtMs), { hour: 'numeric', minute: '2-digit' });
      return t('remoteSemantic.note.quota', { time });
    }
    default: return null;
  }
}

export function SemanticNote({ meta }: { meta: RemoteSemantic.SemanticMeta | undefined }) {
  const { t } = useTranslation();
  const localizer = useLocalizer();
  const text = semanticNoteText(meta, t as TFunction, localizer);
  if (!text) return null;
  return <div class="semantic-note" role="status" data-testid="semantic-note">{text}</div>;
}

/**
 * Task 0244 D2: this site's own Ideas engines (`search.mode` server or browser) understand English only.
 * When one of them answered a query that is not English, say so (the search is never blocked).
 * `engineIsLocal` is false in remote mode: the hosted service handles other languages, and its
 * keyword fallback is not an English-only engine.
 */
export function englishOnlyNoteText(query: string, uiLanguage: string, engineIsLocal: boolean, t: TFunction): string | null {
  if (!engineIsLocal || !RemoteSemantic.isLikelyNonEnglishQuery(query, uiLanguage)) return null;
  return t('remoteSemantic.note.englishOnly');
}

/**
 * Whether this site's own English-only engine answered: from the result's `source`
 * (`remote`, or a remote-mode `keyword` fallback, is not it). With no meta
 * (an engine that reports none) falls back to whether remote search is configured.
 */
export function engineIsLocalFor(meta: RemoteSemantic.SemanticMeta | undefined, remoteConfigured: boolean): boolean {
  if (!meta) return !remoteConfigured;
  if (meta.source === 'remote') return false;
  if (meta.source === 'keyword') return !remoteConfigured && !meta.notice;
  return true;
}

export function EnglishOnlyNote({ query, engineIsLocal }: { query: string; engineIsLocal: boolean }) {
  const { t, i18n } = useTranslation();
  const text = englishOnlyNoteText(query, i18n.language, engineIsLocal, t as TFunction);
  if (!text) return null;
  return <div class="semantic-note" role="status" data-testid="semantic-note-english-only">{text}</div>;
}
