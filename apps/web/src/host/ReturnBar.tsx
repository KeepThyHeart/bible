import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { appHost, openApp } from './appHost';
import { clearReturnNote, getReturnNote, subscribeReturnNote } from './returnTo';
import { useReadable } from './useReadable';

/** A strip above the reader with a way back to the app that sent the person here (see `returnTo`). */
export function ReturnBar() {
  const { t } = useTranslation();
  const [note, setNote] = useState(getReturnNote);
  const activeId = useReadable(appHost).activeId;
  useEffect(() => subscribeReturnNote(() => setNote(getReturnNote())), []);
  // Back in that app by any way (the browser's Back too): the note is used up. Only a move into the app counts,
  // since the note is written while the app is still on screen.
  const before = useRef(activeId);
  useEffect(() => {
    const moved = before.current !== activeId;
    before.current = activeId;
    if (moved && note && activeId === note.appId) clearReturnNote();
  }, [note, activeId]);
  if (!note || activeId === note.appId) return null;
  return (
    <div class="return-bar" role="navigation" aria-label={note.label}>
      <button type="button" class="return-bar__back" data-testid="return-bar-back" onClick={() => { clearReturnNote(); void openApp(note.appId, note.route); }}>
        <i class="fa-solid fa-chevron-left rtl-mirror" aria-hidden="true" />
        <span>{note.label}</span>
      </button>
      <button type="button" class="return-bar__dismiss" data-testid="return-bar-dismiss" title={t('connectionBanner.dismiss')} aria-label={t('connectionBanner.dismiss')} onClick={clearReturnNote}>
        <i class="fa-solid fa-xmark" aria-hidden="true" />
      </button>
    </div>
  );
}
