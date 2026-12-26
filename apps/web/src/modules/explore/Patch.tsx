import { useState } from 'preact/hooks';
import type { Explore } from '@bible/core/browser';
import { useTranslation } from 'react-i18next';
import { artUrl } from './artUrl';
import type { ArtSize } from './artUrl';

export interface PatchProps {
  badge: Explore.ExploreBadge;
  /** Highest level earned (0 = none: the patch is shown plain gray). */
  level: number;
  /** Shown width = height in CSS pixels. Lists use 96-160 with the 160 picture; the big patch uses 720. */
  size: number;
  /** Which picture to fetch. Default: 720 above 160 px, else 160. */
  art?: ArtSize;
  /** The text alternative; default "{name} patch" plus the level. */
  name: string;
  /** Eager loading for the page's main patch. */
  eager?: boolean;
  class?: string;
}

/** A small flat stand-in when the module has no picture (or it failed to load). No words in the picture. */
function FlatPatch({ seed, size }: { seed: string; size: number }) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <svg class="explore-patch__flat" viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <circle cx="50" cy="50" r="46" fill={`hsl(${h} 45% 62%)`} />
      <circle cx="50" cy="50" r="46" fill="none" stroke={`hsl(${h} 45% 30%)`} stroke-width="6" />
      <path d="M50 24 60 50 50 76 40 50Z" fill={`hsl(${h} 45% 94%)`} />
    </svg>
  );
}

/**
 * The patch picture with its stars. The stitching is in the module's picture, not drawn here. Fixed width
 * and height so a list never jumps; lazy except the page's main patch. Not earned: gray and faded.
 */
export function Patch({ badge, level, size, art, name, eager, class: cls }: PatchProps) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const pic: ArtSize = art ?? (size > 160 ? 720 : 160);
  const stars = badge.emblems.filter((e) => e.level <= level);
  const alt = level >= 1 ? t('explore.patch.altLevel', { name, level }) : t('explore.patch.alt', { name });
  return (
    <span class={`explore-patch${level < 1 ? ' explore-patch--unearned' : ''}${cls ? ` ${cls}` : ''}`} style={{ inlineSize: `${size}px`, blockSize: `${size}px` }} role="img" aria-label={alt}>
      {failed ? <FlatPatch seed={badge.def.key} size={size} /> : (
        <img
          class="explore-patch__img" src={artUrl(badge.artKey, pic)} width={size} height={size} alt=""
          loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(true)}
        />
      )}
      {stars.map((e) => (
        <img
          key={e.level} class="explore-patch__star" src={artUrl(e.artKey, 160)} alt="" loading={eager ? 'eager' : 'lazy'}
          style={{ left: `${e.x}%`, top: `${e.y}%` }} /* rtl-physical: x is measured from the picture's left edge; the picture is not mirrored */
        />
      ))}
    </span>
  );
}
