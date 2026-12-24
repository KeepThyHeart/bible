import React from 'react';
import { openBible } from '../services/ensureBiblePane';
import { getProductName } from '../config/appConfig';
import { useI18n } from '../contexts/useI18n';
import { translateWithDefault } from '../utils/translateWithDefault';

/**
 * Header wordmark: a bible glyph plus the product name stacked over a small
 * letter-spaced tagline, in the theme accent - the desktop counterpart of the
 * web header's `.header__logo` / `.header__wordmark` (apps/web/src/
 * components/Header.tsx, styles/_header.scss).
 *
 * Why two lines rather than one: "Keep Thy Heart Bible Reader" on a single
 * line eats a column of a header that has none to give (the layout dropdown,
 * search field and header actions all follow it in the same flex row). The
 * split reads as a name plus a descriptor and stays about as tall as the
 * search field.
 *
 * The two halves come from the catalog rather than from `branding.json`,
 * mirroring the web app (`app.name` / `app.tagline` in its `ui.json`):
 * `AppConfig` only carries the joined `productName` and splitting it in code
 * would be guesswork against a value maintainers are free to change. The
 * configured name is still authoritative - it is the element's tooltip and
 * accessible name.
 *
 * It is also the way back to the Bible from any app: a button inside the
 * heading that opens Study.
 */
export const AppWordmark: React.FC = () => {
  const { t } = useI18n();
  const productName = getProductName();
  const name = t('ui.appWordmark.name');
  const tagline = t('ui.appWordmark.tagline');
  const study = translateWithDefault(t, 'apps.study.title', 'Bible');

  return (
    <h1
      className="flex-shrink-0 m-0 font-bold whitespace-nowrap"
      aria-label={productName}
      data-testid="app-wordmark"
      style={{ color: 'var(--theme-accent-primary)' }}
    >
      <button
        type="button"
        className="flex items-center gap-2 font-bold text-start rounded cursor-pointer hover:opacity-80"
        aria-label={productName}
        title={study}
        data-testid="app-wordmark-button"
        onClick={() => { void openBible(); }}
      >
        <svg
          className="w-5 h-5 flex-shrink-0"
          viewBox="0 0 448 512"
          fill="currentColor"
          aria-hidden="true"
          focusable="false"
        >
          {/* The product mark, filled: Font Awesome Free "book-bible" (solid),
              the exact glyph in `resources/icon.svg` and in the web header's
              `fa-solid fa-book-bible`. Desktop inlines the path rather than
              pulling in an icon font. Attribution: THIRD-PARTY-NOTICES.md
              section 4. */}
          <path d="M96 512c-53 0-96-43-96-96L0 96C0 43 43 0 96 0L400 0c26.5 0 48 21.5 48 48l0 288c0 20.9-13.4 38.7-32 45.3l0 66.7c17.7 0 32 14.3 32 32s-14.3 32-32 32L96 512zm0-128c-17.7 0-32 14.3-32 32s14.3 32 32 32l256 0 0-64-256 0zM192 80l0 48-48 0c-8.8 0-16 7.2-16 16l0 32c0 8.8 7.2 16 16 16l48 0 0 112c0 8.8 7.2 16 16 16l32 0c8.8 0 16-7.2 16-16l0-112 48 0c8.8 0 16-7.2 16-16l0-32c0-8.8-7.2-16-16-16l-48 0 0-48c0-8.8-7.2-16-16-16l-32 0c-8.8 0-16 7.2-16 16z" />
        </svg>
        {/* leading-[1.05] on both lines is what keeps the stack compact enough
            to sit in a single-row header. */}
        <span className="flex flex-col" style={{ lineHeight: 1.05 }}>
          <span className="text-base">{name}</span>
          <span
            className="uppercase"
            style={{
              fontSize: '0.59375rem',
              letterSpacing: '0.14em',
              fontWeight: 600,
              // Same recipe as the web tagline: mostly accent, pulled towards the
              // secondary text colour so it reads as a subtitle, not a second
              // heading. color-mix keeps it correct in every theme without a
              // per-theme token.
              color: 'color-mix(in srgb, var(--theme-accent-primary) 62%, var(--theme-text-secondary))',
            }}
          >
            {tagline}
          </span>
        </span>
      </button>
    </h1>
  );
};
