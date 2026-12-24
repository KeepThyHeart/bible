import React from 'react';
import { useI18n } from '../../contexts/useI18n';
import { openModuleManager } from '../../utils/openModuleManager';
import type { ModuleManagerTab } from '../../stores/module/types';

/**
 * Plain-language replacement for a raw "failed to open file ..." message when a
 * book, dictionary or other module cannot be read. The technical text stays
 * behind a "Details" disclosure.
 */
export const ModuleMissingNotice: React.FC<{
  /** Which module type to filter the Module Manager to, and the noun used in the message. */
  kind?: 'book' | 'dictionary' | 'commentary';
  detail?: string | null;
  onRetry?: () => void;
  testId?: string;
}> = ({ kind, detail, onRetry, testId = 'module-missing-notice' }) => {
  const { t } = useI18n();
  const titleKey = kind === 'book' ? 'moduleMissing.titleBook' : 'moduleMissing.titleResource';
  return (
    <div className="flex flex-col items-center justify-center h-full gap-sm px-md text-center" role="alert" data-testid={testId}>
      <div className="text-text-primary">{t(titleKey)}</div>
      <div className="text-text-secondary text-sm">{t('moduleMissing.hint')}</div>
      <div className="flex gap-sm">
        <button
          type="button"
          onClick={() => openModuleManager(kind as ModuleManagerTab | undefined)}
          className="px-md py-sm bg-accent text-text-on-accent rounded hover:bg-accent-hover"
          style={{ minHeight: 40 }}
        >
          {t('moduleMissing.openModuleManager')}
        </button>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="px-md py-sm bg-control text-text-primary rounded hover:bg-control-hover"
            style={{ minHeight: 40 }}
          >
            {t('moduleMissing.tryAgain')}
          </button>
        )}
      </div>
      {detail && <TechnicalDetails detail={detail} />}
    </div>
  );
};

/** A collapsed "Details" disclosure for the raw error text. */
export const TechnicalDetails: React.FC<{ detail: string }> = ({ detail }) => {
  const { t } = useI18n();
  return (
    <details className="text-xs text-text-secondary max-w-full" data-testid="module-error-details">
      <summary className="cursor-pointer">{t('moduleMissing.details')}</summary>
      <div className="mt-1 break-words select-text">{detail}</div>
    </details>
  );
};
