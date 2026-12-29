import React from 'react';
import { useI18n } from '../../contexts/useI18n';
import { usePreferencesStore } from '../../stores/usePreferencesStore';
import { presetForScale, scaleForPreset, TEXT_SIZE_PRESETS } from '../../utils/textSizePresets';

/**
 * One obvious "Text size" control: Small / Normal / Large / Extra large.
 * Sets the whole-app Text scale. A scale that is not one of the four (set with
 * the sliders or Ctrl+Plus) shows nothing selected and a "Custom" note; it is
 * only replaced when the reader picks a size.
 */
export const TextSizeChooser: React.FC<{ firstButtonRef?: React.Ref<HTMLButtonElement> }> = ({ firstButtonRef }) => {
  const { t } = useI18n();
  const scale = usePreferencesStore(s => s.globalFontScale);
  const setScale = usePreferencesStore(s => s.setGlobalFontScale);
  const current = presetForScale(scale);
  const labelId = React.useId();

  return (
    <div data-testid="text-size-chooser">
      <div id={labelId} className="text-sm font-medium mb-2" style={{ color: 'var(--theme-text-primary)' }}>
        {t('textSize.heading')}
      </div>
      <div role="radiogroup" aria-labelledby={labelId} className="grid grid-cols-4 gap-1">
        {TEXT_SIZE_PRESETS.map((p, i) => {
          const selected = p.id === current;
          return (
            <button
              key={p.id}
              ref={i === 0 ? firstButtonRef : undefined}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`text-size-${p.id}`}
              onClick={() => setScale(scaleForPreset(p.id))}
              className="rounded px-1 py-2 text-sm font-medium transition-colors"
              style={{
                minHeight: 44,
                backgroundColor: selected ? 'var(--theme-accent-primary)' : 'var(--theme-bg-tertiary)',
                color: selected ? 'var(--theme-accent-text)' : 'var(--theme-text-primary)',
                border: '1px solid var(--theme-border-primary)',
              }}
            >
              {t(p.labelKey)}
            </button>
          );
        })}
      </div>
      {current === null && (
        <p className="text-xs mt-1" style={{ color: 'var(--theme-text-secondary)' }} data-testid="text-size-custom">
          {t('textSize.custom', { percent: Math.round(scale * 100) })}
        </p>
      )}
    </div>
  );
};
