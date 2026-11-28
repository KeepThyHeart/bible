/**
 * The account screens (lazy chunk): a thin host for the shared `@bible/ui` Account components. It decides what each
 * dialog id shows, wires callbacks to the `AccountStore` and localizes every string (`accounts.*`, labels from
 * `labels.ts`). Used by the dialog (`AccountDialog.tsx`) and by Settings > Account (`AccountSettingsView.tsx`).
 */
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { useSyncExternalStore } from 'preact/compat';
import type { ComponentType } from 'preact';
import { useTranslation } from 'react-i18next';
import { Sync } from '@bible/core/browser';
import {
  AccountPanel, Activity, ChangePasswordForm, ConfirmDeletesDialog, IdentityPanel, ItemHistory, ModeSetting, PrivacyPanel,
  RecentlyDeleted, RecoverForm, RecoveryCodeStep, RestoreForm, SignInForm, SignUpForm, SyncPausedBanner, SyncStatusBadge,
  SyncWritingSetting,
} from '@bible/ui';
import type {
  AccountPanelProps, ActivityProps, ChangePasswordFormProps, ConfirmDeletesDialogProps, IdentityPanelProps, ItemHistoryProps,
  ModeSettingProps, PrivacyPanelProps, RecentlyDeletedProps, RecoverFormProps, RecoveryCodeStepProps, RestoreFormProps,
  SignInFormProps, SignUpFormProps, SyncPausedBannerProps, SyncStatusBadgeProps, SyncWritingSettingProps,
} from '@bible/ui';
import { accountStore } from './instance';
import type { AccountStore, AccountDialogId, ErrorScope } from './accountStore';
import { CONFIRM_DELETES_AT, isSignedIn } from './accountStore';
import { describeSummary, recordTypeLabel } from './describe';
import { failureKey, failureToken } from './errors';
import { accountLabels } from './labels';

// Shared components are typed against React; Preact (aliased as react) renders them fine.
const SignUp = SignUpForm as unknown as ComponentType<SignUpFormProps>;
const RecoveryStep = RecoveryCodeStep as unknown as ComponentType<RecoveryCodeStepProps>;
const SignIn = SignInForm as unknown as ComponentType<SignInFormProps>;
const Recover = RecoverForm as unknown as ComponentType<RecoverFormProps>;
const Panel = AccountPanel as unknown as ComponentType<AccountPanelProps>;
const ChangePassword = ChangePasswordForm as unknown as ComponentType<ChangePasswordFormProps>;
const Privacy = PrivacyPanel as unknown as ComponentType<PrivacyPanelProps>;
const Identity = IdentityPanel as unknown as ComponentType<IdentityPanelProps>;
const Mode = ModeSetting as unknown as ComponentType<ModeSettingProps>;
const SyncWriting = SyncWritingSetting as unknown as ComponentType<SyncWritingSettingProps>;
const Restore = RestoreForm as unknown as ComponentType<RestoreFormProps>;
const Trash = RecentlyDeleted as unknown as ComponentType<RecentlyDeletedProps>;
const History = ItemHistory as unknown as ComponentType<ItemHistoryProps>;
const ActivityList = Activity as unknown as ComponentType<ActivityProps>;
const PausedBanner = SyncPausedBanner as unknown as ComponentType<SyncPausedBannerProps>;
const ConfirmDeletes = ConfirmDeletesDialog as unknown as ComponentType<ConfirmDeletesDialogProps>;
export const StatusBadge = SyncStatusBadge as unknown as ComponentType<SyncStatusBadgeProps>;

/** zxcvbn-ts feedback keys that have an `accounts.feedback.<key>` string; others are dropped. */
export const FEEDBACK_KEYS = new Set([
  'straightRow', 'keyPattern', 'simpleRepeat', 'extendedRepeat', 'sequences', 'recentYears', 'dates', 'topTen',
  'topHundred', 'common', 'similarToCommon', 'wordByItself', 'namesByThemselves', 'commonNames', 'userInputs', 'pwned',
  'l33t', 'reverseWords', 'allUppercase', 'capitalization', 'dictionary', 'extraWords', 'anotherWord', 'useWords',
  'useLonger', 'noNeed', 'repeated', 'associatedYears',
]);

const SERVER_SEES_KEYS = ['accounts.serverSees.1', 'accounts.serverSees.2', 'accounts.serverSees.3'];

export function useAccountState(store: AccountStore = accountStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** A one-field form (unlock password, current password, backup password). */
function SingleFieldForm(props: {
  title?: string; label: string; submitLabel: string; busy: boolean; error?: string; hint?: string;
  onSubmit(value: string): void | Promise<unknown>; secondary?: { label: string; onClick(): void };
}) {
  const [value, setValue] = useState('');
  const id = `account-field-${props.label.replace(/\W+/g, '-')}`;
  const submit = (e: Event): void => {
    e.preventDefault();
    if (value === '' || props.busy) return;
    void props.onSubmit(value);
  };
  return (
    <form class="kth-account" onSubmit={submit} noValidate>
      {props.title ? <h2 class="kth-account__title">{props.title}</h2> : null}
      <div class="kth-field">
        <label for={id}>{props.label}</label>
        <input
          id={id} class="kth-input" type="password" value={value} autoComplete="current-password" spellcheck={false}
          disabled={props.busy} onInput={(e) => setValue((e.target as HTMLInputElement).value)}
        />
        {props.hint ? <p class="kth-field__hint">{props.hint}</p> : null}
      </div>
      {props.error ? <p class="kth-account__error" role="alert">{props.error}</p> : null}
      <div class="kth-account__actions">
        <button type="submit" class="kth-btn kth-btn--primary" disabled={props.busy || value === ''}>{props.submitLabel}</button>
        {props.secondary ? (
          <button type="button" class="kth-account__link" onClick={props.secondary.onClick} disabled={props.busy}>{props.secondary.label}</button>
        ) : null}
      </div>
    </form>
  );
}

/** Components await a promise and reset their form on success: failures must reject so the form stays open. */
const must = async (p: Promise<boolean>): Promise<void> => { if (!(await p)) throw new Error('failed'); };
const when = (ms: number): string => new Date(ms).toLocaleString();
const formatBytes = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Signed-in view: banners (paused, backup warning, unverified), the account panel and the links to the other screens. */
export function SignedInView({ store = accountStore }: { store?: AccountStore }) {
  const { t } = useTranslation();
  const s = useAccountState(store);
  const labels = useMemo(() => accountLabels(t, s.info?.historyDays), [t, s.info?.historyDays]);
  // A username account has no verified email by design: never gate or nag it (0235 Req 3).
  const unverified = s.account && !s.account.emailVerified && s.account.hasUsername !== true && s.account.hasEmail !== false;
  // An unverified email-only account is waiting for the user, not failing: the banner and the badge say so, no red error.
  const waitingVerify = s.status.error?.code === 'email_unverified';
  const err = s.error?.scope === 'account' ? t(failureKey(s.error.token))
    : s.status.error && !waitingVerify ? t(failureKey(failureToken(s.status.error.code))) : undefined;
  const historyOn = s.info?.historyDays !== 0;
  const tCount = (key: string, n: number, extra?: { size?: string }): string => t(`accounts.accountPanel.${key}Count`, { count: n, ...extra });
  const paused = s.status.paused;
  const pausedTotal = paused?.deletes ?? 0;
  return (
    <div class="kth-account__stack" data-testid="accounts-signed-in">
      {paused ? (
        <PausedBanner
          direction={paused.direction}
          deletes={Object.entries(paused.byKind).map(([typeLabel, count]) => ({ typeLabel, count }))}
          onContinue={() => store.askContinueDeletes(paused.direction, pausedTotal)}
          onKeep={() => must(store.keepFromBrake(paused.direction))}
        />
      ) : null}
      {s.status.warning?.code === 'backup_failed' ? (
        <p class="kth-account__notice" role="status" data-testid="accounts-backup-failed">{t('accounts.backupFailed.text')}</p>
      ) : null}
      {s.error?.scope === 'pause' ? <p class="kth-account__error" role="alert">{t(failureKey(s.error.token))}</p> : null}
      {unverified ? (
        <div class="kth-account__notice" role="status" data-testid="accounts-unverified">
          <p>{t('accounts.unverified')}</p>
          <button type="button" class="kth-btn kth-btn--sm" disabled={s.busy || s.notice?.id === 'resent'} onClick={() => { void store.resendVerification(); }}>
            {s.notice?.id === 'resent' ? t('accounts.resent') : t('accounts.resend')}
          </button>
        </div>
      ) : null}
      <Panel
        email={s.profile?.email}
        username={s.profile?.username}
        mode={s.accountMode?.mode}
        emailVerified={s.account?.emailVerified !== false}
        escrowStale={s.accountMode?.escrowStale === true}
        tCount={tCount}
        status={s.status}
        usage={{ bytesUsed: s.account?.bytesUsed ?? 0, quotaBytes: s.account?.quotaBytes ?? s.info?.quotaBytes ?? 0 }}
        devices={s.devices}
        labels={labels.accountPanel}
        lastRecoveryAt={store.recoveryNoticeDismissed(s.account?.lastRecoveryAt) ? undefined : s.account?.lastRecoveryAt}
        onDismissRecoveryNotice={() => store.dismissRecoveryNotice(s.account?.lastRecoveryAt)}
        rotateRecommended={s.account?.rotateRecommended === true}
        onRotate={() => store.openDialog('rotateKeys')}
        localOnly={s.syncWriting === false ? s.status.localOnly : undefined}
        onIdentity={() => store.openDialog('identity')}
        onMode={() => store.openDialog('mode')}
        onTrash={historyOn ? () => store.openDialog('trash') : undefined}
        onActivity={historyOn ? () => store.openDialog('activity') : undefined}
        onSyncNow={() => { void store.syncNow(); }}
        onRevoke={async (id) => { await store.revokeDevice(id); }}
        onChangePassword={() => store.openDialog('changePassword')}
        onNewRecoveryCode={() => store.openDialog('newRecoveryCode')}
        onSignOut={async (wipe) => { await store.signOut(wipe); }}
      />
      {s.syncWriting !== undefined ? (
        <SyncWriting
          enabled={s.syncWriting} busy={s.busy} labels={labels.syncWriting}
          error={s.error?.scope === 'syncWriting' ? t(failureKey(s.error.token)) : undefined}
          onChange={(v) => must(store.setSyncWriting(v))}
        />
      ) : null}
      {err ? <p class="kth-account__error" role="alert">{err}</p> : null}
      <BackupsList store={store} />
      <p class="kth-account__links">
        <button type="button" class="kth-account__link" onClick={() => store.openDialog('privacy')}>{t('accounts.privacy.title')}</button>
        {historyOn ? <>{' '}<button type="button" class="kth-account__link" onClick={() => store.openDialog('deleteHistory')}>{t('accounts.deleteHistory.link')}</button></> : null}
      </p>
      {s.confirm?.kind === 'brake' ? <ConfirmFor store={store} /> : null}
    </div>
  );
}

const BACKUP_KIND_KEY = { daily: 'accounts.backups.daily', event: 'accounts.backups.event' } as const;

/** The automatic backups kept in this browser, each with a Download button (the worker hands over bytes only on that click). */
export function BackupsList({ store = accountStore }: { store?: AccountStore }) {
  const { t } = useTranslation();
  const s = useAccountState(store);
  // The list is read when the section is shown (and again on a brake / pause), so a new backup appears.
  useEffect(() => { void store.loadBackups(); }, [store]);
  if (s.backups === undefined) return null;
  return (
    <section class="kth-account__section" data-testid="accounts-backups">
      <h3 class="kth-account__subtitle">{t('accounts.backups.title')}</h3>
      <p class="kth-account__muted">{t('accounts.backups.intro')}</p>
      {s.backups.length === 0 ? <p class="kth-account__muted">{t('accounts.backups.empty')}</p> : (
        <ul class="kth-account__devices">
          {s.backups.map((b) => (
            <li key={b.name} class="kth-account__device">
              <div class="kth-account__device-info">
                <span class="kth-account__device-name">{t(BACKUP_KIND_KEY[b.kind])}</span>
                <span class="kth-account__muted">{when(b.at)} - {formatBytes(b.size)}</span>
              </div>
              <button type="button" class="kth-btn kth-btn--sm" disabled={s.busy} onClick={() => { void store.downloadBackup(b.name); }}>{t('accounts.backups.download')}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The "are you sure" dialog for a mass delete (brake Continue, or a restore that deletes). */
function ConfirmFor({ store }: { store: AccountStore }) {
  const { t } = useTranslation();
  const s = useAccountState(store);
  const labels = useMemo(() => accountLabels(t, s.info?.historyDays), [t, s.info?.historyDays]);
  if (!s.confirm) return null;
  return (
    <ConfirmDeletes
      count={s.confirm.count} labels={labels.confirmDeletes}
      onConfirm={() => { void store.acceptConfirm(); }} onCancel={() => store.cancelConfirm()}
    />
  );
}

/** Signed-out view for Settings: the two entry points. */
export function SignedOutView({ store = accountStore }: { store?: AccountStore }) {
  const { t } = useTranslation();
  const s = useAccountState(store);
  const locked = s.status.state === 'locked';
  return (
    <div class="kth-account__stack" data-testid="accounts-signed-out">
      <p class="kth-account__muted">{t(locked ? 'accounts.lockedAs' : 'accounts.intro')} {locked ? <strong>{s.login ?? s.status.accountEmail}</strong> : null}</p>
      <div class="kth-account__actions">
        {locked ? (
          <button type="button" class="kth-btn kth-btn--primary" onClick={() => store.openDialog('unlock')}>{t('accounts.unlock.submit')}</button>
        ) : (
          <>
            <button type="button" class="kth-btn kth-btn--primary" onClick={() => store.openDialog('signIn')}>{t('accounts.signIn.title')}</button>
            <button type="button" class="kth-btn" onClick={() => store.openDialog('signUp')}>{t('accounts.createAccount')}</button>
          </>
        )}
      </div>
    </div>
  );
}

/** One dialog screen. */
export function AccountScreen({ dialog, store = accountStore }: { dialog: AccountDialogId; store?: AccountStore }) {
  const { t } = useTranslation();
  const s = useAccountState(store);
  const labels = useMemo(() => accountLabels(t, s.info?.historyDays), [t, s.info?.historyDays]);
  const errorFor = (...scopes: ErrorScope[]): string | undefined =>
    s.error && scopes.includes(s.error.scope) ? t(failureKey(s.error.token)) : undefined;

  const email = s.profile?.email ?? s.status.accountEmail ?? store.knownEmail;
  const username = s.profile?.username;
  const userInputs = useMemo(() => [...Sync.emailUserInputs(email), ...(username ? [username] : [])], [email, username]);
  const checkStrength = useCallback(
    async (pw: string) => {
      const r = await Sync.passwordStrength(pw, userInputs);
      return { score: r.score, feedback: r.feedback.filter((k) => FEEDBACK_KEYS.has(k)).map((k) => t(`accounts.feedback.${k}`)) };
    },
    [t, userInputs],
  );
  const link = (to: AccountDialogId, key: string) => (
    <button type="button" class="kth-account__link" onClick={() => store.openDialog(to)}>{t(key)}</button>
  );

  switch (dialog) {
    case 'signUp': {
      if (!s.info) return <p>{t('accounts.loading')}</p>;
      if (!s.info.signupOpen) {
        return <div class="kth-account__stack"><p class="kth-account__notice">{t('accounts.signupClosed')}</p>{link('signIn', 'accounts.haveAccount')}</div>;
      }
      return (
        <div class="kth-account__stack">
          <SignUp
            labels={labels.signUp} checkStrength={checkStrength} busy={s.busy} error={errorFor('signUp')}
            minAge={s.info.minAge} termsUrl={s.info.termsUrl} privacyUrl={s.info.privacyUrl}
            escrowAvailable={Boolean(s.info.escrow)} allowUsernameOnly={s.info.allowUsernameOnly !== false}
            usernameTaken={s.usernameTaken === true}
            onSubmit={async (v) => {
              await store.signUp({
                email: v.email, username: v.username, password: v.password, private: v.private, syncWriting: v.syncWriting,
              });
            }}
          />
          <p class="kth-account__links">{link('signIn', 'accounts.haveAccount')}</p>
        </div>
      );
    }
    case 'recovery':
      return s.recoveryCode ? (
        <div class="kth-account__stack">
          <RecoveryStep
            code={s.recoveryCode} labels={labels.recoveryCode}
            onDownload={() => store.saveRecoveryCode()} onConfirmed={() => store.confirmRecoveryCode()}
          />
        </div>
      ) : null;
    case 'signIn':
      return (
        <div class="kth-account__stack">
          <SignIn
            labels={labels.signIn} showRemember busy={s.busy} error={errorFor('signIn')}
            onSubmit={async (v) => { await store.signIn(v); }} onForgot={() => store.openDialog('recover')}
          />
          <p class="kth-account__links">{s.info && !s.info.signupOpen ? <span class="kth-account__muted">{t('accounts.signupClosed')}</span> : link('signUp', 'accounts.createAccount')}</p>
        </div>
      );
    case 'recover':
    case 'startOver':
      return (
        <div class="kth-account__stack">
          <Recover
            labels={labels.recover} checkStrength={checkStrength} busy={s.busy} error={errorFor('recover')}
            onRecover={async (v) => { await store.recover(v); }}
            onStartOver={async (login) => { await store.requestStartOver(login); }}
          />
          <p class="kth-account__links">{link('signIn', 'accounts.haveAccount')}</p>
        </div>
      );
    case 'resetPassword':
      // The link's token decides the flow (`resetMode`): Recoverable accounts restore by email, private ones start fresh.
      if (!s.resetMode) return <p>{t('accounts.resetLink.checking')}</p>;
      return (
        <div class="kth-account__stack">
          <Restore
            mode={s.resetMode} checkStrength={checkStrength} busy={s.busy} error={errorFor('resetPassword')} hasEmail
            labels={labels.restore} startOverLabels={labels.startOver}
            onRestore={(v) => must(store.restoreWithEmailLink(v))}
            onStartFresh={(v) => must(store.resetPassword(v))}
          />
        </div>
      );
    case 'unlock':
      return (
        <div class="kth-account__stack">
          <p class="kth-account__row">
            <span class="kth-account__muted">{t('accounts.lockedAs')}</span> <strong class="kth-account__email">{s.login ?? s.status.accountEmail}</strong>
          </p>
          <SingleFieldForm
            title={t('accounts.unlock.title')} label={t('accounts.unlock.password')} submitLabel={t('accounts.unlock.submit')}
            busy={s.busy} error={errorFor('unlock')} onSubmit={(pw) => store.unlock(pw)}
            secondary={{ label: t('accounts.unlock.signOut'), onClick: () => { void store.signOut(false); } }}
          />
        </div>
      );
    case 'account':
      return isSignedIn(s.status) ? <SignedInView store={store} /> : <SignedOutView store={store} />;
    case 'changePassword':
      return (
        <ChangePassword
          labels={labels.changePassword} checkStrength={checkStrength} busy={s.busy} error={errorFor('changePassword')}
          onCancel={() => store.openDialog('account')} onSubmit={async (v) => { await store.changePassword(v); }}
        />
      );
    case 'newRecoveryCode':
      return (
        <SingleFieldForm
          title={t('accounts.accountPanel.newRecoveryCode')} label={t('accounts.newCode.password')}
          submitLabel={t('accounts.newCode.submit')} busy={s.busy} error={errorFor('changePassword')}
          onSubmit={(pw) => store.newRecoveryCode(pw)} secondary={{ label: t('accounts.cancel'), onClick: () => store.openDialog('account') }}
        />
      );
    case 'exportPassword':
      return (
        <SingleFieldForm
          title={t('accounts.privacy.exportEncrypted')} label={t('accounts.exportPassword.label')} hint={t('accounts.exportPassword.hint')}
          submitLabel={t('accounts.exportPassword.submit')} busy={s.busy} error={errorFor('privacy')}
          onSubmit={(pw) => store.exportEncrypted(pw)} secondary={{ label: t('accounts.cancel'), onClick: () => store.openDialog('privacy') }}
        />
      );
    case 'identity':
      return (
        <div class="kth-account__stack">
          <Identity
            email={s.profile?.email} emailPending={s.profile?.emailPending} username={s.profile?.username}
            mode={s.accountMode?.mode ?? 'private'} escrowStored={s.accountMode?.escrowStored} escrowStale={s.accountMode?.escrowStale === true}
            emailVerified={s.account?.emailVerified !== false} busy={s.busy} error={errorFor('identity')} labels={labels.identity}
            onSetEmail={(v) => must(store.setEmail(v))} onRemoveEmail={(v) => must(store.removeEmail(v))}
            onSetUsername={(v) => must(store.setUsername(v))} onResendEmail={() => must(store.resendEmail())} onClose={() => store.openDialog('account')}
          />
        </div>
      );
    case 'mode':
      return (
        <div class="kth-account__stack">
          <Mode
            mode={s.accountMode?.mode ?? 'private'} escrowStale={s.accountMode?.escrowStale} escrowStored={s.accountMode?.escrowStored}
            hasVerifiedEmail={Boolean(s.profile?.email) && s.account?.emailVerified !== false}
            escrowAvailable={Boolean(s.info?.escrow)} busy={s.busy} error={errorFor('mode')} labels={labels.mode}
            onSetMode={(v) => must(store.setMode(v))} onCancel={() => store.openDialog('account')}
          />
        </div>
      );
    case 'rotateKeys':
      return (
        <SingleFieldForm
          title={t('accounts.rotate.title')} label={t('accounts.rotate.password')} submitLabel={t('accounts.rotate.submit')}
          busy={s.busy} error={errorFor('rotateKeys')} onSubmit={(pw) => store.rotateKeys(pw)}
          secondary={{ label: t('accounts.cancel'), onClick: () => store.openDialog('account') }}
        />
      );
    case 'deleteHistory':
      return (
        <SingleFieldForm
          title={t('accounts.deleteHistory.title')} hint={t('accounts.deleteHistory.intro', { days: s.info?.historyDays ?? 30 })} label={t('accounts.deleteHistory.password')}
          submitLabel={t('accounts.deleteHistory.submit')} busy={s.busy} error={errorFor('deleteHistory')}
          onSubmit={(pw) => store.deleteHistory(pw)} secondary={{ label: t('accounts.cancel'), onClick: () => store.openDialog('account') }}
        />
      );
    case 'trash':
      return (
        <div class="kth-account__stack">
          {s.deleted === undefined ? (
            errorFor('history') ? <p class="kth-account__error" role="alert">{errorFor('history')}</p> : <p class="kth-account__muted" data-testid="accounts-trash-loading">{t('accounts.history.loading')}</p>
          ) : (
            <Trash
              items={s.deleted.map((d) => {
                const typeLabel = recordTypeLabel(d.type, t);
                return { id: d.id, type: d.type, typeLabel, summary: describeSummary(d.summary, typeLabel), deletedAt: when(d.deletedAt) };
              })}
              busy={s.busy} error={errorFor('history')} labels={labels.recentlyDeleted}
              intro={typeof s.info?.historyDays === 'number' && s.info.historyDays > 0 ? t('accounts.recentlyDeleted.introDays', { count: s.info.historyDays }) : undefined}
              onRestore={async (ids) => {
                const r = await store.restoreDeleted(ids);
                return r;
              }}
            />
          )}
          {s.confirm?.kind === 'restore' ? <ConfirmFor store={store} /> : null}
          <p class="kth-account__links">{link('account', 'accounts.back')}</p>
        </div>
      );
    case 'history':
      return (
        <div class="kth-account__stack">
          {s.versions ? (
            <History
              versions={s.versions.map((v) => ({ id: v.id, at: when(v.at), device: v.device, text: v.text, deleted: v.deleted, current: v.current }))}
              current={s.versions.find((v) => v.current)?.text ?? ''}
              busy={s.busy} error={errorFor('history')} labels={labels.itemHistory}
              onRestore={(id) => must(store.restoreVersion(id))}
            />
          ) : <p>{t(s.error?.scope === 'history' ? failureKey(s.error.token) : 'accounts.history.loading')}</p>}
          <p class="kth-account__links">{link('account', 'accounts.back')}</p>
        </div>
      );
    case 'activity':
      return (
        <div class="kth-account__stack">
          {s.activity === undefined ? (
            errorFor('history') ? <p class="kth-account__error" role="alert">{errorFor('history')}</p> : <p class="kth-account__muted" data-testid="accounts-activity-loading">{t('accounts.history.loading')}</p>
          ) : (
            <ActivityList
              batches={s.activity.map((b) => ({
                id: b.id, at: when(b.at), device: b.device, system: b.system, undoDeletes: b.undoDeletes, ...(b.partial ? { partial: true } : {}),
                items: b.items.map((i) => {
                  const typeLabel = recordTypeLabel(i.type, t);
                  return { id: i.id, op: i.op, typeLabel, summary: describeSummary(i.summary, typeLabel) };
                }),
              }))}
              confirmThreshold={CONFIRM_DELETES_AT - 1}
              busy={s.busy} error={errorFor('history')} labels={labels.activity} confirmLabels={labels.confirmDeletes}
              onUndo={async (id, o) => store.undo(id, o?.confirm !== false)}
            />
          )}
          <p class="kth-account__links">{link('account', 'accounts.back')}</p>
        </div>
      );
    case 'privacy':
      return (
        <div class="kth-account__stack">
          <p class="kth-account__notice" data-testid="accounts-export-partial">{t('accounts.privacy.exportPartial')}</p>
          <Privacy
            labels={labels.privacy}
            serverSees={SERVER_SEES_KEYS.map((k) => t(k))}
            onExportPlain={async () => { await store.exportPlain(); }}
            onExportEncrypted={async () => { store.openDialog('exportPassword'); }}
            onExportServerData={async () => { await store.exportServerData(); }}
            onDeleteAccount={async (pw) => { await store.deleteAccount(pw); }}
          />
          {errorFor('privacy') ? <p class="kth-account__error" role="alert">{errorFor('privacy')}</p> : null}
          <p class="kth-account__links">{link('account', 'accounts.back')}</p>
        </div>
      );
  }
}
