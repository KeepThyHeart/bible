/** The app's own icon (see `manifest.ts`), marking everything a reading plan adds to the reader. Decorative: the text beside it says it all. */
import React from 'react';
import { AppIconGlyph } from '../../../apps/AppIconGlyph';

const ReadingPlanMark: React.FC = () => (
  <span aria-hidden="true" data-testid="reading-plan-mark"
    style={{ display: 'inline-flex', flex: 'none', color: 'var(--theme-accent-primary, #3b82f6)' }}>
    <AppIconGlyph icon={{ kind: 'builtin', name: 'calendar-check' }} size={18} />
  </span>
);

export default ReadingPlanMark;
