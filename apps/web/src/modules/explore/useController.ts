import { useEffect, useState } from 'preact/hooks';
import type { Explore } from '@bible/core/browser';

/** Re-render when the controller's state changes. */
export function useController(ctl: Explore.ExploreController): number {
  const [, force] = useState(0);
  useEffect(() => ctl.subscribe(() => force((n) => n + 1)), [ctl]);
  return ctl.getVersion();
}
