/**
 * Account UI component contracts (contracts 0063 §14; W5-A builds the components, W5-B/C code against these props).
 * Labels are props with English defaults (package rule); no i18n library, no fetch; kth-* classes only.
 * Each *Labels interface lists every visible string; W5-A exports DEFAULT_*_LABELS.
 */
import type { Sync } from '@bible/core/browser';

type SyncStatus = Sync.SyncStatus;

export interface PasswordStrength { score: 0 | 1 | 2 | 3 | 4; feedback: string[] }

export interface SignUpFormLabels {
  title: string; email: string; password: string; confirmPassword: string; passwordsDiffer: string;
  strength: string; strengthScores: [string, string, string, string, string]; tooWeak: string;
  consentTerms: string; termsLink: string; privacyLink: string;
  /** `{age}` is replaced with `minAge`. */
  ageConfirm: string;
  noRecoveryWarning: string;
  /** Shown instead of `noRecoveryWarning` when the account will be Recoverable (email + server escrow + not private). */
  recoverableNote: string; submit: string; busy: string;
  username: string; usernameHint: string; usernameInvalid: string; usernameTaken: string; usernameOrEmailRequired: string;
  /** The section 6 explainer about what the email is for. */
  emailExplainer: string; emailOptional: string;
  privateMode: string; privateModeHint: string; privateModeForced: string;
  syncWriting: string; syncWritingHint: string;
}
export interface RecoveryCodeLabels {
  title: string; intro: string; warning: string; download: string; copy: string; copied: string;
  /** `{n}` is replaced with the 1-based character position asked for. */
  confirmPrompt: string; confirmCharacter: string; mismatch: string; confirm: string;
}
export interface SignInFormLabels {
  title: string; /** The "Email or username" field. */ login: string; password: string; remember: string; rememberHint: string; forgot: string;
  submit: string; busy: string;
}
export interface RecoverFormLabels {
  title: string; intro: string; /** The "Email or username" field. */ login: string; code: string; newPassword: string; confirmPassword: string;
  passwordsDiffer: string; strength: string; tooWeak: string; submit: string; busy: string;
  noCodeTitle: string; startOverIntro: string; startOverWarning: string; startOver: string; startOverSent: string;
}
export interface AccountPanelLabels {
  title: string; signedInAs: string; usage: string; syncNow: string; lastSynced: string; never: string;
  pending: string; opaque: string;
  /** `{n}` notes skipped as too large, `{size}` the limit (e.g. "1.0 MB"). */
  tooLarge: string; devices: string; thisDevice: string; lastSeen: string; revoke: string;
  changePassword: string; newRecoveryCode: string; signOut: string; signOutKeep: string; signOutWipe: string;
  signOutWipeWarning: string; cancel: string;
  noEmail: string; username: string; mode: string; modeRecoverable: string; modePrivate: string;
  /** A wrap is stored but the email is not verified yet. */ modeRecoverablePending: string;
  /** A wrap is stored but stale (the server key changed): email recovery is paused. */ modeRecoveryPaused: string;
  /** `{time}` is replaced with the formatted time. */
  recoveredNotice: string; dismiss: string; rotateRecommended: string; rotateNow: string;
  /** `{n}` is replaced with the count. */
  localOnly: string; syncWriting: string; yourAccount: string;
  identity: string; changeMode: string; recentlyDeleted: string; activity: string;
}
export interface ChangePasswordLabels {
  title: string; current: string; next: string; confirm: string; passwordsDiffer: string; strength: string;
  tooWeak: string; signOutOthers: string; submit: string; busy: string; cancel: string;
}
export interface PrivacyPanelLabels {
  title: string; serverSeesTitle: string; exportTitle: string; exportPlain: string; exportEncrypted: string;
  exportServerData: string; deleteTitle: string; deleteWarning: string; deletePassword: string; deleteConfirm: string;
  deleteAccount: string; busy: string;
}
export interface SyncStatusLabels {
  /** Neutral state: an email-only account that has not verified its address yet (not an error). */ waitingVerify: string;
  signedOut: string; locked: string; idle: string; syncing: string; offline: string; error: string;
  /** `{n}` is replaced with the pending count. */
  pending: string;
  /** `{time}` is replaced with the formatted time. */
  lastSynced: string;
}

export interface SignUpValues {
  email?: string; username?: string; password: string; consentTerms: boolean; ageConfirmed: boolean;
  /** "Only I can unlock" (private mode). Always true without an email. */
  private: boolean;
  /** "Sync my writing (notes, journal, prayers)"; default false. */
  syncWriting: boolean;
}
export interface SignUpFormProps { onSubmit(v: SignUpValues): Promise<void>;
  checkStrength(pw: string): Promise<PasswordStrength>; minScore?: number; minAge: number; termsUrl?: string; privacyUrl?: string;
  /** False when the server offers no escrow: "Only I can unlock" is then checked and locked. Default true. */
  escrowAvailable?: boolean;
  /** False when the server refuses username-only accounts: an email is then required. Default true. */
  allowUsernameOnly?: boolean;
  /** Set by the host after a 409 conflict_username answer, shown under the username field. */
  usernameTaken?: boolean;
  busy?: boolean; error?: string; labels?: Partial<SignUpFormLabels> }
/** Shows the code, asks for 4 characters at random positions; onConfirmed only after they match. */
export interface RecoveryCodeStepProps { code: string; /* 8 groups */ onConfirmed(): void; onDownload?(): void; labels?: Partial<RecoveryCodeLabels> }
export interface SignInFormProps { onSubmit(v: { login: string; password: string; remember: boolean }): Promise<void>;
  onForgot(): void; showRemember: boolean; busy?: boolean; error?: string; labels?: Partial<SignInFormLabels> }
export interface RecoverFormProps { onRecover(v: { login: string; code: string; newPassword: string }): Promise<void>;
  onStartOver(login: string): Promise<void>; checkStrength: SignUpFormProps['checkStrength']; busy?: boolean; error?: string; labels?: Partial<RecoverFormLabels> }
export type AccountMode = 'recoverable' | 'private';
/** Count strings (`pending`, `opaque`, `tooLarge`, `localOnly`) the host formats with its plural rules; undefined = use the label. */
export type CountLabel = (key: 'pending' | 'opaque' | 'tooLarge' | 'localOnly', n: number, extra?: { size?: string }) => string | undefined;
export interface AccountPanelProps { email?: string; username?: string; mode?: AccountMode;
  /** The address is verified (default true). With `mode` recoverable and false the panel says recovery starts once it is. */ emailVerified?: boolean;
  /** The stored escrow wrap is stale: email recovery is paused. */ escrowStale?: boolean;
  /** The host's plural-aware formatter for the count strings. */ tCount?: CountLabel;
  status: SyncStatus; usage: { bytesUsed: number; quotaBytes: number };
  devices: Array<{ id: string; name: string; lastSeenAt: string; current: boolean }>;
  /** ISO time of an email recovery the user has not dismissed yet; shows the notice. */
  lastRecoveryAt?: string | null; onDismissRecoveryNotice?(): void;
  /** The server says the master key may be compromised: prompts the user to rotate (onNewRecoveryCode / onRotate). */
  rotateRecommended?: boolean; onRotate?(): void;
  /** Items kept on this device only (writing while "Sync my writing" is off). */
  localOnly?: number; syncWriting?: boolean; onSyncWriting?(): void;
  onIdentity?(): void; onMode?(): void; onTrash?(): void; onActivity?(): void;
  onSyncNow(): void; onRevoke(id: string): Promise<void>; onChangePassword(): void; onNewRecoveryCode(): void;
  onSignOut(wipeLocal: boolean): Promise<void>; labels?: Partial<AccountPanelLabels> }
export interface ChangePasswordFormProps { onSubmit(v: { current: string; next: string; signOutOthers: boolean }): Promise<void>;
  checkStrength: SignUpFormProps['checkStrength']; busy?: boolean; error?: string; labels?: Partial<ChangePasswordLabels>;
  /** Shows a Cancel button when given (added in M3). */ onCancel?(): void }
export interface PrivacyPanelProps { onExportPlain(): Promise<void>; onExportEncrypted(): Promise<void>; onExportServerData(): Promise<void>;
  onDeleteAccount(password: string): Promise<void>; serverSees: string[]; labels?: Partial<PrivacyPanelLabels> }
export interface SyncStatusBadgeProps { status: SyncStatus; onClick?(): void; labels?: Partial<SyncStatusLabels> }

/* ---- Task 0235: identity, mode, history, activity ---- */
type L<K extends string> = Record<K, string>;
type Check = (pw: string) => Promise<PasswordStrength>;

/** One item the host could not restore or undo (and why). Never carries content. */
export interface SkippedItem { id?: string; summary: string; reason: string }
export interface ItemRef { id: string; /** Machine type, e.g. 'user_note'. */ type: string; /** Human type label, e.g. 'Notes'. */ typeLabel: string; summary: string }

export type IdentityPanelLabels = L<'title' | 'email' | 'noEmail' | 'pendingEmail' | 'addEmail' | 'changeEmail' | 'newEmail' | 'removeEmail'
  | 'removeEmailBlocked' | 'username' | 'noUsername' | 'setUsername' | 'changeUsername' | 'newUsername' | 'usernameInvalid' | 'currentPassword'
  | 'save' | 'busy' | 'cancel' | 'verifyHint' | 'resend' | 'resent'>;
export interface IdentityPanelProps {
  email?: string; /** A new address waiting for its verification link. */ emailPending?: string; username?: string; mode: AccountMode;
  /** The address is verified (default true) and the stored wrap is current: with all of these email recovery works. */
  emailVerified?: boolean; escrowStale?: boolean; escrowStored?: boolean;
  onSetEmail(v: { email: string; password: string }): Promise<void>;
  onRemoveEmail(v: { password: string }): Promise<void>;
  onSetUsername(v: { username: string; password: string }): Promise<void>;
  /** Mail the pending address's verification link again (shown only with `emailPending`). */
  onResendEmail?(): Promise<void>;
  onClose?(): void; busy?: boolean; error?: string; labels?: Partial<IdentityPanelLabels> }

export type ModeSettingLabels = L<'title' | 'recoverable' | 'recoverableHint' | 'private' | 'privateHint' | 'signsOutOthers' | 'clearHistory'
  | 'clearHistoryHint' | 'password' | 'escrowStale' | 'needsEmail' | 'noEscrow' | 'submit' | 'busy' | 'cancel' | 'current' | 'pendingVerify'>;
export interface ModeSettingProps {
  mode: AccountMode; /** A verified email exists (needed for Recoverable). */ hasVerifiedEmail: boolean; escrowAvailable: boolean;
  /** The server escrow key changed: the account reads as private until the wrap is added again. */ escrowStale?: boolean;
  /** An escrow wrap is stored although the mode reads private: "Only I can unlock" can still be submitted to remove it. */ escrowStored?: boolean;
  onSetMode(v: { mode: AccountMode; password: string; clearHistory: boolean }): Promise<void>;
  onCancel?(): void; busy?: boolean; error?: string; labels?: Partial<ModeSettingLabels> }

export type SyncWritingLabels = L<'title' | 'label' | 'hint' | 'confirmOff' | 'password' | 'turnOff' | 'turnOn' | 'cancel' | 'busy'>;
export interface SyncWritingSettingProps {
  enabled: boolean; onChange(v: { enabled: boolean; password?: string }): Promise<void>; busy?: boolean; error?: string;
  labels?: Partial<SyncWritingLabels> }

export type StartOverFormLabels = L<'title' | 'intro' | 'warning' | 'email' | 'newPassword' | 'confirmPassword' | 'passwordsDiffer' | 'strength'
  | 'tooWeak' | 'submit' | 'busy'>;
export interface StartOverFormProps {
  /** The account has an email: the user retypes it (the server compares it with its hash). */ hasEmail: boolean;
  checkStrength: Check; onSubmit(v: { newPassword: string; email?: string }): Promise<void>; busy?: boolean; error?: string;
  labels?: Partial<StartOverFormLabels> }

export type RestoreFormLabels = L<'title' | 'intro' | 'newPassword' | 'confirmPassword' | 'passwordsDiffer' | 'strength' | 'tooWeak'
  | 'noSignIn' | 'submit' | 'busy' | 'startFresh' | 'privateIntro'>;
export interface RestoreFormProps {
  /** Answer of reset/check. `private` accounts can only start fresh. */ mode: AccountMode; checkStrength: Check;
  onRestore(v: { newPassword: string; signIn: boolean }): Promise<void>;
  onStartFresh(v: { newPassword: string; email?: string }): Promise<void>; hasEmail?: boolean;
  busy?: boolean; error?: string; labels?: Partial<RestoreFormLabels>; startOverLabels?: Partial<StartOverFormLabels> }

export interface DeletedItem extends ItemRef { deletedAt: string }
export interface RestoreReport { restored: number; skipped: SkippedItem[] }
export type RecentlyDeletedLabels = L<'title' | 'intro' | 'empty' | 'selectAll' | 'selectNone' | 'restoreSelected' | 'restore' | 'deleted'
  | 'restoredCount' | 'skippedTitle' | 'busy'>;
export interface RecentlyDeletedProps {
  /** Replaces the default retention text (the host knows the server's `historyDays`). */ intro?: string;
  items: DeletedItem[]; onRestore(ids: string[]): Promise<RestoreReport | void>; busy?: boolean; error?: string;
  labels?: Partial<RecentlyDeletedLabels> }

export interface ItemVersion { id: string; at: string; device: string; text: string; deleted?: boolean; /** The live version: marked, and not restorable. */ current?: boolean }
export type ItemHistoryLabels = L<'title' | 'empty' | 'versions' | 'current' | 'deleted' | 'device' | 'diffTitle' | 'noChange' | 'restore' | 'busy' | 'added' | 'removed'>;
export interface ItemHistoryProps {
  /** Newest first. */ versions: ItemVersion[]; /** The item's text now. */ current: string;
  onRestore(versionId: string): Promise<void>; busy?: boolean; error?: string; labels?: Partial<ItemHistoryLabels> }

export type ActivityOp = 'add' | 'edit' | 'delete';
export interface ActivityBatch {
  id: string; at: string; device: string; /** Initial upload etc.: no Undo. */ system?: boolean; undone?: boolean;
  items: Array<{ id: string; summary: string; typeLabel: string; op: ActivityOp }>;
  /** How many items undoing this batch would delete (the host knows); over `confirmThreshold` asks first. */ undoDeletes?: number;
  /** A huge batch shown from its first pages only: `items.length` is a lower bound ("N+ items") and `undoDeletes` is not final. */ partial?: boolean;
}
/** `needsConfirm`: the undo did not run; it would delete this many items (only answered when `confirm: false` was passed). */
export interface UndoReport { skipped: SkippedItem[]; needsConfirm?: number }
export type ActivityLabels = L<'title' | 'empty' | 'system' | 'undo' | 'undone' | 'opAdd' | 'opEdit' | 'opDelete' | 'skippedTitle' | 'busy' | 'device' | 'more' | 'partial'>;
export interface ActivityProps {
  batches: ActivityBatch[]; onUndo(batchId: string, opts?: { confirm?: boolean }): Promise<UndoReport | void>; confirmThreshold?: number; maxItemsShown?: number;
  busy?: boolean; error?: string; labels?: Partial<ActivityLabels>; confirmLabels?: Partial<ConfirmDeletesLabels> }

export type SyncPausedLabels = L<'sendTitle' | 'receiveTitle' | 'sendBody' | 'receiveBody' | 'continue' | 'keepThem' | 'keepMine' | 'busy'>;
export interface SyncPausedBannerProps {
  /** send: this device is about to delete things on the server; receive: other devices deleted things that are still here. */
  direction: 'send' | 'receive'; deletes: Array<{ typeLabel: string; count: number }>;
  onContinue(): Promise<void> | void; /** send: keep them (restore); receive: keep mine. */ onKeep(): Promise<void> | void;
  busy?: boolean; labels?: Partial<SyncPausedLabels> }

export type ConfirmDeletesLabels = L<'title' | 'body' | 'confirm' | 'cancel'>;
export interface ConfirmDeletesDialogProps {
  /** `{n}` in the body is replaced with the total. */ count: number; byType?: Array<{ typeLabel: string; count: number }>;
  onConfirm(): void; onCancel(): void; labels?: Partial<ConfirmDeletesLabels> }
