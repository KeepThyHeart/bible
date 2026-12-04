import type { DisplayVersification } from '@bible/core/browser';
import { moduleStore } from '../stores/moduleStore';

/**
 * The numbering of the Bible called `abbreviation`, from the module manifest (`/api/modules`);
 * KJV when unknown or undeclared. Kept apart from `paneNumbering` so the pure label functions
 * stay free of the store.
 */
export function numberingForModule(abbreviation: string | undefined | null): DisplayVersification {
  if (!abbreviation) return 'kjv';
  const m = moduleStore.getBibleModules().find((b) => b.abbreviation === abbreviation);
  return m?.display_versification === 'synodal' ? 'synodal' : 'kjv';
}
