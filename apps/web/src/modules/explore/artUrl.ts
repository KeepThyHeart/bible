import { API_BASE } from '../../utils/apiUrl';

/** Picture sizes the module carries (spec section 10: lists use 160, the big patch 720). */
export type ArtSize = 160 | 720;

export function artUrl(artKey: string, size: ArtSize): string {
  return `${API_BASE}/api/explore/art/${encodeURIComponent(artKey)}/${size}`;
}
