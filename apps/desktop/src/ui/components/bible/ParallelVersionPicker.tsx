import React from 'react';
import { Bdi } from '@bible/ui';
import { useI18n } from '../../contexts/useI18n';

/** Parallel view shows two to four translations side by side. */
export const PARALLEL_MIN = 2;
export const PARALLEL_MAX = 4;

export interface ParallelVersionPickerProps {
  availableBibles: Array<{ abbreviation: string; name: string }>;
  /**
   * The versions listed when the picker opens, in column order: the pane's own translation when
   * starting a comparison, the versions on screen when changing one. Empty strings are ignored.
   */
  initial: string[];
  onCancel: () => void;
  onConfirm: (versions: string[]) => void;
}

const iconButtonClass =
  'w-7 h-7 flex items-center justify-center rounded text-text-secondary hover:bg-background-hover hover:text-text-primary disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent';

/**
 * Chooses the translations Parallel view compares, one at a time.
 *
 * The list starts with the reader's own translation. "Add compare version" opens a search over the
 * versions not yet chosen; picking one adds it at the end. Each chosen version can be moved up or
 * down (the order is the column order, left to right) or removed. Comparing needs at least two.
 *
 * It replaced four dropdowns that each listed every installed Bible: readers found a long list to
 * scroll through in each, and no obvious way to go from three versions back to two.
 */
const ParallelVersionPicker: React.FC<ParallelVersionPickerProps> = ({
  availableBibles,
  initial,
  onCancel,
  onConfirm,
}) => {
  const { t } = useI18n();
  const [chosen, setChosen] = React.useState<string[]>(() =>
    initial.filter((v, i) => v && initial.indexOf(v) === i).slice(0, PARALLEL_MAX));
  const [adding, setAdding] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const searchRef = React.useRef<HTMLInputElement>(null);
  const addButtonRef = React.useRef<HTMLButtonElement>(null);
  const compareRef = React.useRef<HTMLButtonElement>(null);
  const searchId = React.useId();

  React.useEffect(() => {
    if (adding) searchRef.current?.focus({ preventScroll: true });
  }, [adding]);

  const nameOf = (abbr: string) => availableBibles.find(b => b.abbreviation === abbr)?.name ?? abbr;
  const canAdd = chosen.length < PARALLEL_MAX && availableBibles.some(b => !chosen.includes(b.abbreviation));
  const enough = chosen.length >= PARALLEL_MIN;

  const needle = query.trim().toLowerCase();
  const matches = availableBibles.filter(b => !chosen.includes(b.abbreviation) && (!needle
    || b.abbreviation.toLowerCase().includes(needle)
    || b.name.toLowerCase().includes(needle)));

  const closeSearch = (refocus: boolean) => {
    setAdding(false);
    setQuery('');
    if (refocus) requestAnimationFrame(() => addButtonRef.current?.focus({ preventScroll: true }));
  };

  const add = (abbr: string) => {
    const next = [...chosen, abbr];
    setChosen(next);
    setAdding(false);
    setQuery('');
    // Focus where the next step is: another version, or Compare once there are enough.
    requestAnimationFrame(() => {
      if (next.length >= PARALLEL_MIN || !addButtonRef.current) compareRef.current?.focus({ preventScroll: true });
      else addButtonRef.current.focus({ preventScroll: true });
    });
  };

  const remove = (abbr: string) => setChosen(prev => prev.filter(v => v !== abbr));

  const move = (index: number, by: -1 | 1) => {
    setChosen(prev => {
      const target = index + by;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  return (
    <div
      data-testid="parallel-version-picker"
      className="bg-surface rounded-lg shadow-xl w-[440px] max-w-[90vw] max-h-[85vh] overflow-hidden flex flex-col"
      style={{ backgroundColor: 'var(--theme-bg-primary)' }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-labelledby="parallel-picker-title"
    >
      <div className="px-4 py-3 border-b border-border flex-shrink-0">
        <h3 id="parallel-picker-title" className="text-lg font-semibold">{t('biblePaneOverlays.parallelTitle')}</h3>
        <p className="text-xs text-text-secondary mt-1">{t('biblePaneOverlays.parallelSubtitle')}</p>
      </div>

      <div className="px-4 py-3 overflow-y-auto flex-1 min-h-0">
        {/* The chosen versions, in column order. */}
        <ol className="space-y-1.5" data-testid="parallel-chosen">
          {chosen.map((abbr, i) => (
            <li
              key={abbr}
              className="flex items-center gap-2 ps-2 pe-1 py-1 rounded border border-border"
              data-testid={`parallel-chosen-${abbr}`}
            >
              <span className="text-xs text-text-secondary w-4 text-end tabular-nums">{i + 1}.</span>
              <span className="font-semibold text-sm"><Bdi>{abbr}</Bdi></span>
              <span className="text-sm text-text-secondary truncate min-w-0 flex-1">{nameOf(abbr)}</span>
              <button
                type="button"
                className={iconButtonClass}
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={t('biblePaneOverlays.parallelMoveUp', { abbr })}
                title={t('biblePaneOverlays.parallelMoveUp', { abbr })}
                data-testid={`parallel-up-${abbr}`}
              >
                <span aria-hidden="true">↑</span>
              </button>
              <button
                type="button"
                className={iconButtonClass}
                onClick={() => move(i, 1)}
                disabled={i === chosen.length - 1}
                aria-label={t('biblePaneOverlays.parallelMoveDown', { abbr })}
                title={t('biblePaneOverlays.parallelMoveDown', { abbr })}
                data-testid={`parallel-down-${abbr}`}
              >
                <span aria-hidden="true">↓</span>
              </button>
              <button
                type="button"
                className={iconButtonClass}
                onClick={() => remove(abbr)}
                aria-label={t('parallelBibleView.removeVersion', { abbr })}
                title={t('parallelBibleView.removeVersion', { abbr })}
                data-testid={`parallel-remove-${abbr}`}
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ol>

        {/* Add one more: a search over the versions not chosen yet. */}
        {canAdd && !adding && (
          <button
            ref={addButtonRef}
            type="button"
            className="mt-2 w-full px-3 py-1.5 rounded border border-dashed border-border text-sm text-accent hover:bg-background-hover text-start"
            onClick={() => setAdding(true)}
            aria-expanded={false}
            data-testid="parallel-add"
          >
            <span aria-hidden="true" className="me-1">+</span>
            {t('biblePaneOverlays.parallelAdd')}
          </button>
        )}
        {adding && (
          <div
            className="mt-2 rounded border border-border shadow-md overflow-hidden"
            style={{ backgroundColor: 'var(--theme-bg-secondary)' }}
            data-testid="parallel-add-popup"
          >
            <div className="p-2 border-b border-border">
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    // Closes this search only, not the whole picker.
                    e.preventDefault();
                    e.stopPropagation();
                    closeSearch(true);
                  } else if (e.key === 'Enter' && matches.length > 0) {
                    e.preventDefault();
                    add(matches[0].abbreviation);
                  }
                }}
                placeholder={t('biblePaneOverlays.parallelFilter')}
                aria-label={t('biblePaneOverlays.parallelFilter')}
                aria-controls={searchId}
                className="w-full px-2 py-1.5 border border-border rounded text-sm"
                style={{ backgroundColor: 'var(--theme-input-bg)', color: 'var(--theme-input-text)' }}
                data-testid="parallel-filter"
              />
            </div>
            <ul id={searchId} className="max-h-56 overflow-y-auto py-1" data-testid="parallel-version-list">
              {matches.map(bible => (
                <li key={bible.abbreviation}>
                  <button
                    type="button"
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-start hover:bg-background-hover"
                    onClick={() => add(bible.abbreviation)}
                    data-testid={`parallel-option-${bible.abbreviation}`}
                  >
                    <span className="font-semibold"><Bdi>{bible.abbreviation}</Bdi></span>
                    <span className="text-text-secondary truncate min-w-0">{bible.name}</span>
                  </button>
                </li>
              ))}
              {matches.length === 0 && (
                <li className="px-3 py-2 text-sm text-text-muted">{t('biblePaneOverlays.parallelNoMatches')}</li>
              )}
            </ul>
            <div className="px-2 py-1.5 border-t border-border flex justify-end">
              <button
                type="button"
                className="px-2 py-1 text-xs rounded hover:bg-background-hover"
                onClick={() => closeSearch(true)}
              >
                {t('biblePaneOverlays.cancel')}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="px-4 py-3 border-t border-border flex items-center justify-end gap-2 flex-shrink-0">
        {!enough && (
          <p className="me-auto text-xs text-text-secondary" role="status" data-testid="parallel-need-two">
            {t('biblePaneOverlays.parallelNeedTwo')}
          </p>
        )}
        <button
          type="button"
          className="px-3 py-1.5 text-sm rounded hover:bg-background-hover"
          onClick={onCancel}
        >
          {t('biblePaneOverlays.cancel')}
        </button>
        <button
          ref={compareRef}
          type="button"
          className="px-3 py-1.5 text-sm bg-accent text-text-on-accent rounded hover:bg-accent-hover disabled:opacity-50"
          disabled={!enough}
          onClick={() => onConfirm(chosen)}
          data-testid="parallel-compare"
        >
          {t('biblePaneOverlays.compareVersions', { v1: chosen.length })}
        </button>
      </div>
    </div>
  );
};

export default ParallelVersionPicker;
