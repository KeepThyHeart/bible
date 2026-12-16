import type { LinkOutcome } from '../../lib/screenLink';

type T = (key: string, options: { defaultValue: string }) => string;

/**
 * What to tell the person after linking a screen. Each cause has its own words,
 * because "That code did not work" for a server that was down, or for a presentation
 * that had ended, sends them looking in the wrong place.
 */
export function linkOutcomeText(t: T, outcome: LinkOutcome | 'start-failed'): string {
  switch (outcome) {
    case 'ok':
      return t('present.displays.linked', { defaultValue: 'Screen linked' });
    case 'unknown':
      return t('present.displays.linkUnknown', { defaultValue: 'That code is unknown or has expired' });
    case 'ended':
      return t('present.displays.linkEnded', { defaultValue: 'This presentation has ended. Start a new presentation and try again' });
    case 'throttled':
      return t('present.displays.linkThrottled', { defaultValue: 'Too many tries. Wait a few minutes and try again.' });
    case 'start-failed':
      return t('present.displays.linkStartFailed', { defaultValue: 'Could not start a presentation to link the screen to' });
    default:
      return t('present.displays.linkError', { defaultValue: 'Could not reach the server' });
  }
}
