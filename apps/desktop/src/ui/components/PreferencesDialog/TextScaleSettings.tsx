/**
 * TextScaleSettings.tsx
 *
 * The two whole-app size sliders at the top of the Fonts tab: Text scale
 * (`globalFontScale`, multiplies every text size) and UI size
 * (`uiControlFontSize`, scales the interface chrome like zoom). They lived in
 * General until the font-related tabs were merged into one.
 */

import React from 'react';
import { useI18n } from '../../contexts/useI18n';
import { usePreferencesStore } from '../../stores/usePreferencesStore';

export const TextScaleSettings: React.FC = () => {
  const { t } = useI18n();
  const {
    globalFontScale, setGlobalFontScale,
    uiControlFontSize, setUiControlFontSize,
  } = usePreferencesStore();

  const scalePercent = Math.round(globalFontScale * 100);

  return (
    <div className="space-y-8">
      {/* Global Font Scale */}
      <div>
        <label
          htmlFor="preferences-global-font-scale"
          className="block text-sm font-medium mb-1"
          style={{ color: 'var(--theme-text-primary)' }}
        >
          {t('preferencesDialog.globalFontScaleLabel', { percent: scalePercent, })}
        </label>
        <p
          id="preferences-global-font-scale-description"
          className="text-xs mb-3"
          style={{ color: 'var(--theme-text-secondary)' }}
        >
          {t('preferencesDialog.globalFontScaleDescription')}
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label={t('preferencesDialog.decreaseFontScale')}
            onClick={() => setGlobalFontScale(Math.max(0.7, globalFontScale - 0.05))}
            className="w-8 h-8 rounded flex items-center justify-center text-lg font-bold transition-colors"
            style={{
              backgroundColor: 'var(--theme-bg-tertiary)',
              color: 'var(--theme-text-primary)',
              border: '1px solid var(--theme-border-primary)'
            }}
            title={t('preferencesDialog.decreaseFontScale')}
          >
            -
          </button>
          <input
            id="preferences-global-font-scale"
            aria-describedby="preferences-global-font-scale-description"
            type="range"
            min="70"
            max="150"
            step="5"
            value={scalePercent}
            onChange={(e) => setGlobalFontScale(Number(e.target.value) / 100)}
            className="flex-1 h-2 rounded-lg appearance-none cursor-pointer"
          />
          <button
            type="button"
            aria-label={t('preferencesDialog.increaseFontScale')}
            onClick={() => setGlobalFontScale(Math.min(1.5, globalFontScale + 0.05))}
            className="w-8 h-8 rounded flex items-center justify-center text-lg font-bold transition-colors"
            style={{
              backgroundColor: 'var(--theme-bg-tertiary)',
              color: 'var(--theme-text-primary)',
              border: '1px solid var(--theme-border-primary)'
            }}
            title={t('preferencesDialog.increaseFontScale')}
          >
            +
          </button>
          <button
            type="button"
            onClick={() => setGlobalFontScale(1.0)}
            className="text-xs px-2 py-1 rounded transition-colors"
            style={{
              color: 'var(--theme-accent-primary)',
              border: '1px solid var(--theme-border-primary)'
            }}
            title={t('preferencesDialog.resetTo100')}
            aria-label={t('preferencesDialog.resetTo100')}
          >
            {t('preferencesDialog.reset')}
          </button>
        </div>
        {/* Scale ticks - the slider already reports its value and range. */}
        <div
          aria-hidden="true"
          className="flex justify-between text-xs mt-1"
          style={{ color: 'var(--theme-text-muted)' }}
        >
          <span>70%</span>
          <span>100%</span>
          <span>150%</span>
        </div>
      </div>

      {/* UI Control Font Size */}
      <div>
        <label
          htmlFor="preferences-ui-control-font-size"
          className="block text-sm font-medium mb-1"
          style={{ color: 'var(--theme-text-primary)' }}
        >
          {t('preferencesDialog.uiControlFontSizeLabel', { size: uiControlFontSize, })}
        </label>
        <p
          id="preferences-ui-control-font-size-description"
          className="text-xs mb-3"
          style={{ color: 'var(--theme-text-secondary)' }}
        >
          {t('preferencesDialog.uiControlFontSizeDescription')}
        </p>
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>11px</span>
          <input
            id="preferences-ui-control-font-size"
            aria-describedby="preferences-ui-control-font-size-description"
            type="range"
            min="11"
            max="20"
            step="1"
            value={uiControlFontSize}
            onChange={(e) => setUiControlFontSize(Number(e.target.value))}
            className="flex-1 h-2 rounded-lg appearance-none cursor-pointer"
          />
          <span aria-hidden="true" className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>20px</span>
          <button
            type="button"
            onClick={() => setUiControlFontSize(14)}
            className="text-xs px-2 py-1 rounded transition-colors"
            style={{
              color: 'var(--theme-accent-primary)',
              border: '1px solid var(--theme-border-primary)'
            }}
            title={t('preferencesDialog.resetTo14')}
            aria-label={t('preferencesDialog.resetTo14')}
          >
            {t('preferencesDialog.reset')}
          </button>
        </div>
        {/* Preview of UI control size */}
        <div
          className="mt-3 p-3 rounded"
          style={{
            backgroundColor: 'var(--theme-surface-secondary)',
            border: '1px solid var(--theme-border-primary)'
          }}
        >
          <span
            className="font-medium"
            style={{ color: 'var(--theme-text-secondary)', fontSize: `${uiControlFontSize}px` }}
          >
            {t('preferencesDialog.uiControlPreview')}
          </span>
        </div>
      </div>
    </div>
  );
};
