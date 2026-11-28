/**
 * Maps the shared Account components' label sets onto the `accounts` i18n namespace: every field of a
 * `DEFAULT_*_LABELS` object is the key `accounts.<component>.<field>` (`strengthScores` becomes
 * `accounts.signUp.strengthScore0..4`). The components fill `{age}`, `{n}`, `{size}` and `{time}` themselves, so those
 * placeholders are handed back verbatim.
 */
import {
  DEFAULT_ACCOUNT_PANEL_LABELS, DEFAULT_CHANGE_PASSWORD_LABELS, DEFAULT_PRIVACY_LABELS, DEFAULT_RECOVER_LABELS,
  DEFAULT_RECOVERY_CODE_LABELS, DEFAULT_SIGN_IN_LABELS, DEFAULT_SIGN_UP_LABELS, DEFAULT_SYNC_STATUS_LABELS,
  DEFAULT_IDENTITY_LABELS, DEFAULT_MODE_LABELS, DEFAULT_SYNC_WRITING_LABELS, DEFAULT_START_OVER_LABELS,
  DEFAULT_RESTORE_LABELS, DEFAULT_RECENTLY_DELETED_LABELS, DEFAULT_ITEM_HISTORY_LABELS, DEFAULT_ACTIVITY_LABELS,
  DEFAULT_SYNC_PAUSED_LABELS, DEFAULT_CONFIRM_DELETES_LABELS,
  type AccountPanelLabels, type ChangePasswordLabels, type PrivacyPanelLabels, type RecoverFormLabels,
  type RecoveryCodeLabels, type SignInFormLabels, type SignUpFormLabels, type SyncStatusLabels,
  type IdentityPanelLabels, type ModeSettingLabels, type SyncWritingLabels, type StartOverFormLabels, type RestoreFormLabels,
  type RecentlyDeletedLabels, type ItemHistoryLabels, type ActivityLabels, type SyncPausedLabels, type ConfirmDeletesLabels,
} from '@bible/ui';

export type Translate = (key: string, params?: Record<string, unknown>) => string;

const KEEP = { age: '{age}', n: '{n}', size: '{size}', time: '{time}' };

/** Retention days shown when the server's `historyDays` is not known (yet): the server default. */
const DEFAULT_HISTORY_DAYS = 30;

function map<L extends object>(defaults: L, prefix: string, t: Translate, days: number): L {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(defaults)) {
    if (key === 'strengthScores') {
      out[key] = [0, 1, 2, 3, 4].map((i) => t(`accounts.${prefix}.strengthScore${i}`));
    } else {
      out[key] = t(`accounts.${prefix}.${key}`, { ...KEEP, days });
    }
  }
  return out as L;
}

export interface AccountLabelSets {
  signUp: SignUpFormLabels;
  recoveryCode: RecoveryCodeLabels;
  signIn: SignInFormLabels;
  recover: RecoverFormLabels;
  accountPanel: AccountPanelLabels;
  changePassword: ChangePasswordLabels;
  privacy: PrivacyPanelLabels;
  syncStatus: SyncStatusLabels;
  identity: IdentityPanelLabels;
  mode: ModeSettingLabels;
  syncWriting: SyncWritingLabels;
  startOver: StartOverFormLabels;
  restore: RestoreFormLabels;
  recentlyDeleted: RecentlyDeletedLabels;
  itemHistory: ItemHistoryLabels;
  activity: ActivityLabels;
  syncPaused: SyncPausedLabels;
  confirmDeletes: ConfirmDeletesLabels;
}

export function accountLabels(t: Translate, historyDays?: number): AccountLabelSets {
  const days = typeof historyDays === 'number' && historyDays > 0 ? historyDays : DEFAULT_HISTORY_DAYS;
  return {
    signUp: map(DEFAULT_SIGN_UP_LABELS, 'signUp', t, days),
    recoveryCode: map(DEFAULT_RECOVERY_CODE_LABELS, 'recoveryCode', t, days),
    signIn: map(DEFAULT_SIGN_IN_LABELS, 'signIn', t, days),
    recover: map(DEFAULT_RECOVER_LABELS, 'recover', t, days),
    accountPanel: map(DEFAULT_ACCOUNT_PANEL_LABELS, 'accountPanel', t, days),
    changePassword: map(DEFAULT_CHANGE_PASSWORD_LABELS, 'changePassword', t, days),
    privacy: map(DEFAULT_PRIVACY_LABELS, 'privacy', t, days),
    syncStatus: map(DEFAULT_SYNC_STATUS_LABELS, 'syncStatus', t, days),
    identity: map(DEFAULT_IDENTITY_LABELS, 'identity', t, days),
    mode: map(DEFAULT_MODE_LABELS, 'mode', t, days),
    syncWriting: map(DEFAULT_SYNC_WRITING_LABELS, 'syncWriting', t, days),
    startOver: map(DEFAULT_START_OVER_LABELS, 'startOver', t, days),
    restore: map(DEFAULT_RESTORE_LABELS, 'restore', t, days),
    recentlyDeleted: map(DEFAULT_RECENTLY_DELETED_LABELS, 'recentlyDeleted', t, days),
    itemHistory: map(DEFAULT_ITEM_HISTORY_LABELS, 'itemHistory', t, days),
    activity: map(DEFAULT_ACTIVITY_LABELS, 'activity', t, days),
    syncPaused: map(DEFAULT_SYNC_PAUSED_LABELS, 'syncPaused', t, days),
    confirmDeletes: map(DEFAULT_CONFIRM_DELETES_LABELS, 'confirmDeletes', t, days),
  };
}

/** The i18n key prefixes and fields, for the catalog (used by the tests to check every key exists in `en`). */
export function accountLabelKeys(): string[] {
  const sets: Array<[string, object]> = [
    ['signUp', DEFAULT_SIGN_UP_LABELS], ['recoveryCode', DEFAULT_RECOVERY_CODE_LABELS], ['signIn', DEFAULT_SIGN_IN_LABELS],
    ['recover', DEFAULT_RECOVER_LABELS], ['accountPanel', DEFAULT_ACCOUNT_PANEL_LABELS],
    ['changePassword', DEFAULT_CHANGE_PASSWORD_LABELS], ['privacy', DEFAULT_PRIVACY_LABELS], ['syncStatus', DEFAULT_SYNC_STATUS_LABELS],
    ['identity', DEFAULT_IDENTITY_LABELS], ['mode', DEFAULT_MODE_LABELS], ['syncWriting', DEFAULT_SYNC_WRITING_LABELS],
    ['startOver', DEFAULT_START_OVER_LABELS], ['restore', DEFAULT_RESTORE_LABELS], ['recentlyDeleted', DEFAULT_RECENTLY_DELETED_LABELS],
    ['itemHistory', DEFAULT_ITEM_HISTORY_LABELS], ['activity', DEFAULT_ACTIVITY_LABELS], ['syncPaused', DEFAULT_SYNC_PAUSED_LABELS],
    ['confirmDeletes', DEFAULT_CONFIRM_DELETES_LABELS],
  ];
  return sets.flatMap(([prefix, defaults]) =>
    Object.keys(defaults).flatMap((k) =>
      k === 'strengthScores' ? [0, 1, 2, 3, 4].map((i) => `accounts.${prefix}.strengthScore${i}`) : [`accounts.${prefix}.${k}`]));
}
