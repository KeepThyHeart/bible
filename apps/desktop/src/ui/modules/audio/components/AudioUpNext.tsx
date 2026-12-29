/**
 * Shown in place of the progress bar while a pause or a spoken reference plays before a reading: which reference is
 * coming, large enough to read at a glance (a recording speaks only the chapter name before a mid-chapter reading).
 */
import React from 'react';
import { useAudio } from '../audioState';
import { useI18n } from '../../../contexts/useI18n';
import { usePassageLabel } from './usePassageLabel';
import './audio.css';

export const AudioUpNext: React.FC = () => {
  const { t } = useI18n();
  const passage = useAudio((s) => s.upNextPassage);
  const label = useAudio((s) => s.passageLabel);
  const labeler = usePassageLabel();
  if (!passage) return null;
  return (
    <div className="audio-upnext" role="status" data-testid="audio-up-next">
      <span className="audio-upnext__cap">{t('audio.upNext')}</span>
      <span className="audio-upnext__ref">{label ?? labeler.label(passage)}</span>
    </div>
  );
};
