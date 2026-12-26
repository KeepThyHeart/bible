import { useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { Explore } from '@bible/core/browser';
import { bibleStore } from '../../stores/bibleStore';
import { moduleStore } from '../../stores/moduleStore';
import { settingsStore } from '../../stores/settingsStore';
import { useStore } from '../../hooks/useStore';
import { useController } from './useController';

let nextId = 0;

/**
 * "Bible version": the default follows the Bible app ("Same as Bible (KJV)"); a choice is kept in Explore's
 * own settings. Used on every Explore screen except a final review.
 */
export function VersionPicker({ ctl }: { ctl: Explore.ExploreController }) {
  const { t } = useTranslation();
  useController(ctl);
  const idRef = useRef(0);
  if (idRef.current === 0) idRef.current = ++nextId;
  const id = `explore-version-${idRef.current}`;
  const modules = useStore(moduleStore, () => moduleStore.availableModules);
  const readerAbbr = useStore(bibleStore, () => bibleStore.getActiveTab()?.moduleAbbr ?? '');
  const bibles = modules.filter((m) => m.type === 'bible');
  const chosen = ctl.settings.bible ?? '';
  const known = bibles.some((m) => m.abbreviation === chosen);
  const reader = readerAbbr || settingsStore.getDefaultBible();
  return (
    <div class="explore-version">
      <label class="explore-version__label" for={id}>{t('explore.version.label')}</label>
      <select
        id={id} class="kth-select explore-version__select" value={chosen}
        onChange={(e) => { const v = (e.target as HTMLSelectElement).value; void ctl.setBible(v === '' ? undefined : v); }}
      >
        <option value="">{t('explore.version.same', { name: reader })}</option>
        {chosen && !known ? <option value={chosen}>{chosen}</option> : null}
        {bibles.map((m) => <option key={m.abbreviation} value={m.abbreviation}>{`${m.abbreviation} - ${m.name}`}</option>)}
      </select>
    </div>
  );
}
