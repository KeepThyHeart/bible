import { useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { useModalFocus } from '../../../hooks/useModalFocus';

/**
 * A concise, task-oriented help overlay for the Presenter, opened from the `?`
 * key or the Help button rather than folded into the app's own `HelpDialog`:
 * presenting has its own vocabulary (plan, screens, history) that would
 * otherwise crowd a dialog about reading and searching Scripture.
 *
 * Four tabs follow the order of the work: Get started, Prepare, Present,
 * Screens. Each is a short list of points; the strings live in `help.json`
 * under `present.<tab>.<point>` (tab titles `present.tab.<tab>`) and may carry
 * <strong>/<kbd> markup. `defaultValue` keeps the English text until the
 * locale files have the keys.
 *
 * Reuses `.help-dialog` and `.settings-panel-overlay` from the app's own help
 * dialog rather than a bespoke box.
 */

type HelpTab = 'start' | 'prepare' | 'present' | 'screens';

interface HelpPoint { id: string; text: string }

const TAB_LABELS: Record<HelpTab, string> = {
  start: 'Get started',
  prepare: 'Prepare',
  present: 'Present',
  screens: 'Screens',
};

const TABS: Array<{ id: HelpTab; title: string; points: HelpPoint[] }> = [
  {
    id: 'start',
    title: 'Get started',
    points: [
      { id: 'role', text: 'The first time, choose what this device is: <strong>Controller</strong> (your laptop or phone) or <strong>Viewer</strong> (the projector or display). Change it later under <strong>Settings</strong>.' },
      { id: 'screen', text: 'On the controller, open the <strong>Displays</strong> tab. <strong>Open a screen window</strong> shows the screen on a second monitor of this computer.' },
      { id: 'otherDevice', text: 'For another device, scan the QR code on the Displays tab, or open the address shown there and type the code.' },
      { id: 'phone', text: 'To control from a phone: open the screen page on the display, then on the phone choose <strong>Controller</strong> and type the code the screen shows (<strong>Link a screen</strong>), or scan its QR code.' },
    ],
  },
  {
    id: 'prepare',
    title: 'Prepare the service',
    points: [
      { id: 'plan', text: '<strong>Plan</strong> lists your items as cards. Drag to reorder; press a card to edit it, or its play button to show it.' },
      { id: 'notes', text: '<strong>Raw notes</strong> is a text editor. References and hymn names turn into links that open the item.' },
      { id: 'add', text: '<strong>+ Add</strong> puts a Bible passage, hymn or quote into the plan. Choose verses or hymn verses in the dialog before adding.' },
      { id: 'edit', text: 'In the item dialog, <strong>Save</strong> keeps your changes and <strong>Display now</strong> shows the item at once.' },
    ],
  },
  {
    id: 'present',
    title: 'Present',
    points: [
      { id: 'display', text: '<strong>+ Display</strong> shows something once without adding it to the plan. What you show goes up on the screens at once.' },
      { id: 'transport', text: '<strong>Back</strong> and <strong>Next</strong> move through verses or slides; <strong>Hide screen</strong> blanks it and brings it back.' },
      { id: 'command', text: 'The box at the top of Control takes a reference (<kbd>John 3:16</kbd>), a hymn name or a word to search for.' },
      { id: 'history', text: '<strong>History</strong> lists what you showed. Press an entry to show it again.' },
      { id: 'keys', text: 'Keys: <kbd>N</kbd> / <kbd>Shift</kbd>+<kbd>N</kbd> next and previous plan item, <kbd>H</kbd> reveal a highlight, <kbd>X</kbd> clear highlights, <kbd>?</kbd> this help. A clicker\'s arrow keys work too.' },
    ],
  },
  {
    id: 'screens',
    title: 'Screens',
    points: [
      { id: 'settings', text: 'On the screen, move the mouse to show its menu: text size and theme. The same choices are under <strong>Settings</strong> on the controller.' },
      { id: 'hide', text: '<strong>Hide settings</strong> in the screen menu keeps it out of the way. Move the mouse and press <strong>Settings</strong>, or press <kbd>S</kbd>, to bring it back.' },
      { id: 'unlink', text: '<strong>Unlink this screen</strong> sets a screen free so it can follow another presenter.' },
      { id: 'end', text: '<strong>End presentation</strong> (Displays tab) closes every screen. <strong>Leave</strong> only stops controlling from this device.' },
      { id: 'simple', text: 'The <strong>simple viewer</strong> (Settings) is a one-device presenter with no session and no screens to connect.' },
    ],
  },
];

export function PresentHelp(props: { isOpen: boolean; onClose: () => void }) {
  const { t } = useTranslation('help');
  const [tab, setTab] = useState<HelpTab>('start');
  const dialogRef = useRef<HTMLDivElement>(null);
  useEscapeKey(props.isOpen, props.onClose);
  useModalFocus(props.isOpen, dialogRef);

  if (!props.isOpen) return null;

  return (
    <div class="settings-panel-overlay" onClick={props.onClose}>
      <div
        class="help-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="present-help-title"
        ref={dialogRef}
        onClick={event => event.stopPropagation()}>
        <div class="help-dialog__header">
          <h3 id="present-help-title">
            <i class="fa-solid fa-circle-question" style={{ marginInlineEnd: '8px', opacity: 0.5 }} aria-hidden="true" />
            {t('present.title')}
          </h3>
          <button type="button" class="help-dialog__close" onClick={props.onClose} aria-label={t('present.close')}>
            <i class="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </div>

        <div class="help-dialog__tabs">
          {TABS.map(({ id }) => (
            <button
              key={id}
              type="button"
              class={`help-dialog__tab ${tab === id ? 'help-dialog__tab--active' : ''}`}
              onClick={() => setTab(id)}
            >
              {t(`present.tab.${id}`, { defaultValue: TAB_LABELS[id] })}
            </button>
          ))}
        </div>

        <div class="help-dialog__body">
          {TABS.filter(x => x.id === tab).map(current => (
            <section key={current.id} class="help-dialog__section">
              <h4>{t(`present.${current.id}.title`, { defaultValue: current.title })}</h4>
              <ul>
                {current.points.map(point => (
                  <li key={point.id} dangerouslySetInnerHTML={{ __html: t(`present.${current.id}.${point.id}`, { defaultValue: point.text }) }} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
