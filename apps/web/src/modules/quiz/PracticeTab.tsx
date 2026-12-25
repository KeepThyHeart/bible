import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { PracticePanel, PersistNotice, DEFAULT_PRACTICE_LABELS, PRACTICE_STRING_KEYS } from '@bible/ui';
import type { PracticeLabels } from '@bible/ui';
import { isEnabled } from '../../utils/featureFlags';
import { bibleStore } from '../../stores/bibleStore';
import { settingsStore } from '../../stores/settingsStore';
import { useStore } from '../../hooks/useStore';
import {
  ensurePersistenceRequested, getPracticeService, practiceSeedFromUrl, wasPersistenceDenied,
} from './practicePorts';

export const NOTICE_KEY = 'kth.practice.noticeDismissedAt';

function readDismissed(): number {
  try { return Number(localStorage.getItem(NOTICE_KEY)) || 0; } catch { return 0; }
}
function writeDismissed(q: number): void {
  try { localStorage.setItem(NOTICE_KEY, String(q)); } catch { /* ignore */ }
}

/** The notice shows at the first pass, then again each time the book's passed share crosses another 25%. */
export function noticeQuarter(total: number): number {
  return total <= 0 ? 0 : Math.floor(Math.max(0, Math.min(1, total)) * 4) + 1;
}

function usePracticeLabels(): Partial<PracticeLabels> {
  const { t } = useTranslation();
  return useMemo(() => {
    // Templates pass through unchanged: the shared component fills `{name}` itself.
    const out: Record<string, unknown> = {};
    for (const k of PRACTICE_STRING_KEYS) out[k] = t(`quiz.practice.${k}`);
    out.activityNames = Object.fromEntries(
      Object.keys(DEFAULT_PRACTICE_LABELS.activityNames).map((a) => [a, t(`quiz.practice.activity.${a}`)]),
    );
    out.levelNames = [0, 1, 2].map((i) => t(`quiz.practice.level${i}`));
    return out as Partial<PracticeLabels>;
  }, [t]);
}

/** Signed-in state comes from the accounts store when the `accounts` flag is on; otherwise everyone counts as signed out. */
function useAccounts(): { signedIn: boolean; open?: () => void } {
  const [mod, setMod] = useState<null | typeof import('../accounts/instance')>(null);
  const [acc, setAcc] = useState<null | typeof import('../accounts/accountStore')>(null);
  const on = isEnabled('accounts');
  useEffect(() => {
    if (!on) return;
    let live = true;
    void Promise.all([import('../accounts/instance'), import('../accounts/accountStore')]).then(([m, a]) => {
      if (live) { setMod(m); setAcc(a); }
    }).catch(() => {});
    return () => { live = false; };
  }, [on]);
  const [, bump] = useState(0);
  useEffect(() => (mod ? mod.accountStore.subscribe(() => bump((n) => n + 1)) : undefined), [mod]);
  if (!on) return { signedIn: false };
  if (!mod || !acc) return { signedIn: true }; // unknown yet: show no notice
  const signedIn = acc.isSignedIn(mod.accountStore.getSnapshot().status);
  const opfs = typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';
  return { signedIn, open: opfs ? () => mod.accountStore.openDialog('signUp') : undefined };
}

/** `onPassageOpened` is accepted for the Quiz pane's sake; Practice no longer opens passages in the reader. */
export function PracticeTab(_props: { onPassageOpened?: () => void } = {}) {
  const labels = usePracticeLabels();
  const { i18n } = useTranslation();
  const book = useStore(bibleStore, () => bibleStore.getActiveTab()?.book ?? 0);
  const abbr = useStore(bibleStore, () => bibleStore.getActiveTab()?.moduleAbbr ?? '');
  const accounts = useAccounts();
  const service = getPracticeService();
  const [dismissedAt, setDismissedAt] = useState(readDismissed);
  const [denied, setDenied] = useState(wasPersistenceDenied());

  // Ask for lasting storage once, when Practice first shows.
  useEffect(() => {
    let live = true;
    void ensurePersistenceRequested().then(() => { if (live) setDenied(wasPersistenceDenied()); });
    return () => { live = false; };
  }, []);

  const notice = useCallback(({ total }: { total: number }) => {
    if (accounts.signedIn || total <= 0) return null;
    const q = noticeQuarter(total);
    if (q <= dismissedAt) return null;
    return (
      <PersistNotice
        strong={denied}
        onCreateAccount={accounts.open}
        onDismiss={() => { writeDismissed(q); setDismissedAt(q); }}
        labels={{ ...DEFAULT_PRACTICE_LABELS, ...labels } as PracticeLabels}
      />
    );
  }, [accounts.signedIn, accounts.open, dismissedAt, denied, labels]);

  return (
    <PracticePanel
      key={i18n.language /* pack titles are read in the UI language */}
      service={service}
      translation={abbr || settingsStore.getDefaultBible()}
      currentBook={book || undefined}
      seed={practiceSeedFromUrl()}
      notice={notice}
      labels={labels}
    />
  );
}
