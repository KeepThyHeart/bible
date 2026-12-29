/**
 * The question after listening to a plan day ("Mark today's reading as done?"), shown inline at the top of the Reading
 * plans pane whenever the device holds a worthwhile pending record: when the pane opens, when the window comes back,
 * and when listening ends. Nothing is ticked until the user confirms. A failed save keeps the record.
 */
import React, { useCallback, useEffect, useState } from 'react';
import type { ReadingPlans } from '@bible/core/browser';
import { Notice, ReadingPlanListenConfirm } from '@bible/ui';
import type { AudioStore, PendingListenStore } from '@bible/audio';
import { useI18n } from '../../../contexts/useI18n';
import { audioStore, useAudio } from '../../audio/audioState';
import { getReadingPlanService } from '../readingPlansAPI';
import { rpTextWith } from '../rpText';
import { getPendingListenStore, loadConfirmation, type Confirmation } from '../planListenSession';

const ACTIVE = new Set(['playing', 'paused', 'buffering', 'preparing', 'resolving']);

export interface ListenConfirmHostProps {
  service?: ReadingPlans.ReadingPlanService;
  store?: PendingListenStore;
  audio?: AudioStore;
}

const ListenConfirmHost: React.FC<ListenConfirmHostProps> = ({ service = getReadingPlanService(), store = getPendingListenStore(), audio = audioStore }) => {
  const { t } = useI18n();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [failed, setFailed] = useState(false);
  const status = useAudio((s) => s.status, audio);
  const ended = useAudio((s) => s.listSession?.ended === true, audio);

  const check = useCallback(async () => {
    if (ACTIVE.has(audio.status) && audio.listSession && !audio.listSession.ended) return; // still listening
    setConfirmation(await loadConfirmation(service, store));
  }, [audio, service, store]);

  useEffect(() => { void check(); }, [check]);
  useEffect(() => { if (!ACTIVE.has(status) || ended) void check(); }, [status, ended, check]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.removeEventListener('focus', onVisible); document.removeEventListener('visibilitychange', onVisible); };
  }, [check]);

  if (!confirmation) return null;
  const { record, items } = confirmation;
  const planName = record.planName;
  return (
    <div className="kth-card flex flex-col gap-sm" data-testid="listen-confirm" style={{ padding: 'var(--kth-space-4)' }}>
      {failed ? <Notice tone="error" role="alert">{rpTextWith(t, 'readingPlans.listen.confirm.failed', 'Could not mark the readings. Try again.')}</Notice> : null}
      <ReadingPlanListenConfirm
        key={`${record.enrollmentId}:${record.day}:${record.startedAt}`}
        planName={planName}
        day={record.day}
        items={items}
        labels={{
          title: rpTextWith(t, 'readingPlans.listen.confirm.title', "Mark today's reading as done?"),
          intro: rpTextWith(t, 'readingPlans.listen.confirm.intro', 'Choose the readings you finished. The ones you heard to the end are already selected.'),
          heard: rpTextWith(t, 'readingPlans.listen.confirm.heard', 'Heard to the end'),
          notHeard: rpTextWith(t, 'readingPlans.listen.confirm.notHeard', 'Not heard to the end'),
          mark: rpTextWith(t, 'readingPlans.listen.confirm.mark', 'Mark as done'),
          notNow: rpTextWith(t, 'readingPlans.listen.confirm.notNow', 'Not now'),
          readings: t('readingPlans.card.readings'),
          day: (d: number) => rpTextWith(t, 'readingPlans.home.day', `Day ${d}`, { day: d }),
        }}
        onConfirm={(readings) => {
          void service.setReadingsDone(record.enrollmentId, record.day, readings, 'audio').then(
            () => { store.clear(); setFailed(false); setConfirmation(null); },
            () => setFailed(true),
          );
        }}
        onNotNow={() => { store.clear(); setFailed(false); setConfirmation(null); }}
      />
    </div>
  );
};

export default ListenConfirmHost;
