/** English defaults for every Account component (labels are props; the apps supply translations). */
import type {
  AccountPanelLabels, ActivityLabels, ChangePasswordLabels, ConfirmDeletesLabels, IdentityPanelLabels, ItemHistoryLabels,
  ModeSettingLabels, PrivacyPanelLabels, RecentlyDeletedLabels, RecoverFormLabels, RecoveryCodeLabels, RestoreFormLabels,
  SignInFormLabels, SignUpFormLabels, StartOverFormLabels, SyncPausedLabels, SyncStatusLabels, SyncWritingLabels,
} from './types';

export const DEFAULT_SIGN_UP_LABELS: SignUpFormLabels = {
  title: 'Create an account',
  email: 'Email address',
  password: 'Password',
  confirmPassword: 'Confirm password',
  passwordsDiffer: 'The passwords do not match.',
  strength: 'Password strength',
  strengthScores: ['Very weak', 'Weak', 'Fair', 'Good', 'Strong'],
  tooWeak: 'Choose a stronger password.',
  consentTerms: 'I agree to the Terms of Service and the Privacy Policy.',
  termsLink: 'Terms of Service',
  privacyLink: 'Privacy Policy',
  ageConfirm: 'I am at least {age} years old.',
  noRecoveryWarning:
    'Your notes and highlights are encrypted with your password. If you forget it, only your recovery code can unlock them; we cannot reset it for you.',
  submit: 'Create account',
  busy: 'Creating account...',
  username: 'Username',
  usernameHint: '3 to 32 letters, digits, dots, dashes or underscores. Others can find out that a name is taken, so avoid your real name.',
  usernameInvalid: 'Use 3 to 32 characters: letters a-z, digits, dot, dash or underscore, starting with a letter or digit.',
  usernameTaken: 'That username is taken. Choose another.',
  usernameOrEmailRequired: 'Enter an email address or a username.',
  emailExplainer:
    'Your email is only used to help you recover your account. Recovery by email also needs the "we can help you recover it" setting. Without an email, only your recovery code can recover it.',
  emailOptional: 'Email address (optional)',
  privateMode: 'Only I can unlock my data',
  privateModeHint: 'If you lose your password and recovery code, no one can recover your data.',
  privateModeForced: 'Without an email address (or without server support), only you can unlock your data.',
  syncWriting: 'Sync my writing (notes, journal, prayers)',
  syncWritingHint:
    'Highlights, bookmarks, reading plans and Memory always sync. Your notes, journal and prayers stay on this device unless you turn this on. They are end-to-end encrypted either way.',
};

export const DEFAULT_RECOVERY_CODE_LABELS: RecoveryCodeLabels = {
  title: 'Save your recovery code',
  intro: 'This code is the only way to get your data back if you forget your password.',
  warning: 'Store it somewhere safe and private. Anyone who has it can recover your account.',
  download: 'Download',
  copy: 'Copy',
  copied: 'Copied',
  confirmPrompt: 'Character {n}',
  confirmCharacter: 'To confirm you saved it, type these characters from your code.',
  mismatch: 'Those characters do not match your code. Check it and try again.',
  confirm: 'I have saved my code',
};

export const DEFAULT_SIGN_IN_LABELS: SignInFormLabels = {
  title: 'Sign in',
  login: 'Email or username',
  password: 'Password',
  remember: 'Keep me signed in on this device',
  rememberHint: 'Only use this on a device you trust.',
  forgot: 'Forgot your password?',
  submit: 'Sign in',
  busy: 'Signing in...',
};

export const DEFAULT_RECOVER_LABELS: RecoverFormLabels = {
  title: 'Recover your account',
  intro: 'Enter your email address or username, your recovery code and a new password.',
  login: 'Email or username',
  code: 'Recovery code',
  newPassword: 'New password',
  confirmPassword: 'Confirm new password',
  passwordsDiffer: 'The passwords do not match.',
  strength: 'Password strength',
  tooWeak: 'Choose a stronger password.',
  submit: 'Recover account',
  busy: 'Recovering...',
  noCodeTitle: "I don't have my recovery code",
  startOverIntro: 'Without the code, your synced data cannot be decrypted. You can start over with an empty account.',
  startOverWarning: 'Starting over permanently deletes the data stored on the server for this account.',
  startOver: 'Email me a link to start over',
  startOverSent: 'If an account exists for that address, an email is on its way.',
};

export const DEFAULT_ACCOUNT_PANEL_LABELS: AccountPanelLabels = {
  title: 'Account',
  signedInAs: 'Signed in as',
  usage: 'Storage used',
  syncNow: 'Sync now',
  lastSynced: 'Last synced',
  never: 'Never',
  pending: '{n} changes waiting to sync',
  opaque: '{n} items from a newer version are stored safely but not shown here.',
  tooLarge: '{n} notes are too large to sync (over {size}) and stay only on this device.',
  devices: 'Devices',
  thisDevice: 'This device',
  lastSeen: 'Last seen',
  revoke: 'Sign out this device',
  changePassword: 'Change password',
  newRecoveryCode: 'Create a new recovery code',
  signOut: 'Sign out',
  signOutKeep: 'Sign out and keep my data on this device',
  signOutWipe: 'Sign out and remove my data from this device',
  signOutWipeWarning:
    'Anything that has not synced yet will be lost. Your synced data stays in your account.',
  cancel: 'Cancel',
  noEmail: 'No email',
  username: 'Username',
  mode: 'Protection',
  modeRecoverable: 'Encrypted, and we can help you recover it',
  modePrivate: 'Only I can unlock',
  recoveredNotice: 'Your account was recovered by email on {time}. If that was not you, change your password and create a new recovery code.',
  dismiss: 'Dismiss',
  rotateRecommended: 'For safety, please create new account keys now.',
  rotateNow: 'Create new keys',
  localOnly: '{n} items kept on this device only',
  syncWriting: 'Sync my writing (notes, journal, prayers)',
  yourAccount: 'Your account',
  identity: 'Email and username',
  changeMode: 'Change protection',
  recentlyDeleted: 'Recently deleted',
  activity: 'Recent activity',
};

export const DEFAULT_CHANGE_PASSWORD_LABELS: ChangePasswordLabels = {
  title: 'Change password',
  current: 'Current password',
  next: 'New password',
  confirm: 'Confirm new password',
  passwordsDiffer: 'The passwords do not match.',
  strength: 'Password strength',
  tooWeak: 'Choose a stronger password.',
  signOutOthers: 'Sign out my other devices',
  submit: 'Change password',
  busy: 'Changing password...',
  cancel: 'Cancel',
};

export const DEFAULT_PRIVACY_LABELS: PrivacyPanelLabels = {
  title: 'Privacy and your data',
  serverSeesTitle: 'What our server can see',
  exportTitle: 'Export your data',
  exportPlain: 'Export readable data',
  exportEncrypted: 'Export encrypted backup',
  exportServerData: 'Export what the server holds',
  deleteTitle: 'Delete your account',
  deleteWarning: 'This permanently deletes your account and everything stored on the server. It cannot be undone.',
  deletePassword: 'Enter your password to confirm',
  deleteConfirm: 'Delete my account permanently',
  deleteAccount: 'Delete account...',
  busy: 'Working...',
};

export const DEFAULT_SYNC_STATUS_LABELS: SyncStatusLabels = {
  signedOut: 'Not signed in',
  locked: 'Locked',
  idle: 'Synced',
  syncing: 'Syncing...',
  offline: 'Offline',
  error: 'Sync problem',
  pending: '{n} waiting',
  lastSynced: 'Last synced {time}',
};

export const DEFAULT_IDENTITY_LABELS: IdentityPanelLabels = {
  title: 'Email and username',
  email: 'Email',
  noEmail: 'No email',
  pendingEmail: 'Waiting for you to confirm the new address:',
  addEmail: 'Add an email',
  changeEmail: 'Change email',
  newEmail: 'New email address',
  removeEmail: 'Remove email',
  removeEmailBlocked: 'To remove your email you need a username and the "Only I can unlock" setting.',
  username: 'Username',
  noUsername: 'No username',
  setUsername: 'Choose a username',
  changeUsername: 'Change username',
  newUsername: 'New username',
  usernameInvalid: 'Use 3 to 32 characters: letters a-z, digits, dot, dash or underscore, starting with a letter or digit.',
  currentPassword: 'Current password',
  save: 'Save',
  busy: 'Saving...',
  cancel: 'Cancel',
  verifyHint: 'We sent a link to the new address. The change takes effect when you open it.',
  resend: 'Resend the link',
  resent: 'Link sent again.',
};

export const DEFAULT_MODE_LABELS: ModeSettingLabels = {
  title: 'Who can unlock your data',
  recoverable: 'Encrypted, and we can help you recover it',
  recoverableHint: 'Opening the reset link from your email can restore access, even without your recovery code.',
  private: 'Only I can unlock',
  privateHint: 'Encrypted; if you lose your password and recovery code, no one can recover it.',
  signsOutOthers: 'Going private signs out your other devices.',
  clearHistory: 'Also clear the 30-day history kept on the server',
  clearHistoryHint: 'Old versions were protected by the previous setting. Clearing them is safest.',
  password: 'Your password',
  escrowStale: 'The server key changed, so email recovery is paused. Choose "Encrypted, and we can help you recover it" to turn it back on.',
  needsEmail: 'This needs a verified email address.',
  noEscrow: 'This server does not offer email recovery.',
  submit: 'Change setting',
  busy: 'Working...',
  cancel: 'Cancel',
  current: 'Current setting',
};

export const DEFAULT_SYNC_WRITING_LABELS: SyncWritingLabels = {
  title: 'Notes, journal and prayers',
  label: 'Sync my writing (notes, journal, prayers)',
  hint: 'Highlights, bookmarks, reading plans and Memory always sync. Your notes, journal and prayers stay on this device unless you turn this on. They are end-to-end encrypted either way.',
  confirmOff: 'Your notes will be removed from the server and its 30-day history. Each device keeps its own copy.',
  password: 'Your password',
  turnOff: 'Turn off and remove from server',
  turnOn: 'Turn on',
  cancel: 'Cancel',
  busy: 'Working...',
};

export const DEFAULT_START_OVER_LABELS: StartOverFormLabels = {
  title: 'Start fresh',
  intro: 'Choose a new password for an empty account.',
  warning: 'Starting over permanently deletes the data stored on the server for this account.',
  email: 'Retype your account email address',
  newPassword: 'New password',
  confirmPassword: 'Confirm new password',
  passwordsDiffer: 'The passwords do not match.',
  strength: 'Password strength',
  tooWeak: 'Choose a stronger password.',
  submit: 'Start over',
  busy: 'Working...',
};

export const DEFAULT_RESTORE_LABELS: RestoreFormLabels = {
  title: 'Restore your account',
  intro: 'Your data can be restored from your email link. Choose a new password.',
  newPassword: 'New password',
  confirmPassword: 'Confirm new password',
  passwordsDiffer: 'The passwords do not match.',
  strength: 'Password strength',
  tooWeak: 'Choose a stronger password.',
  noSignIn: "Only set the new password, don't sign in here",
  submit: 'Restore my account',
  busy: 'Restoring...',
  startFresh: 'Start fresh instead',
  privateIntro: 'This account is set to "Only I can unlock", so email cannot restore it. You can use your recovery code, or start fresh.',
};

export const DEFAULT_RECENTLY_DELETED_LABELS: RecentlyDeletedLabels = {
  title: 'Recently deleted',
  intro: 'Deleted items are kept for 30 days.',
  empty: 'Nothing was deleted recently.',
  selectAll: 'Select all',
  selectNone: 'Select none',
  restoreSelected: 'Restore selected ({n})',
  restore: 'Restore',
  deleted: 'Deleted',
  restoredCount: '{n} items restored.',
  skippedTitle: 'These items could not be restored',
  busy: 'Restoring...',
};

export const DEFAULT_ITEM_HISTORY_LABELS: ItemHistoryLabels = {
  title: 'Version history',
  empty: 'No earlier versions.',
  versions: 'Versions',
  current: 'Now',
  deleted: 'Deleted',
  device: 'Device',
  diffTitle: 'Changes compared with now',
  noChange: 'Same as now.',
  restore: 'Restore this version',
  busy: 'Restoring...',
  added: 'Added since',
  removed: 'Removed since',
};

export const DEFAULT_ACTIVITY_LABELS: ActivityLabels = {
  title: 'Recent activity',
  empty: 'No recent changes.',
  system: 'Initial upload',
  undo: 'Undo',
  undone: 'Undone',
  opAdd: 'Added',
  opEdit: 'Edited',
  opDelete: 'Deleted',
  skippedTitle: 'These items were left as they are',
  busy: 'Working...',
  device: 'Device',
  more: '{n} more',
};

export const DEFAULT_SYNC_PAUSED_LABELS: SyncPausedLabels = {
  sendTitle: 'Sync paused: many deletions',
  receiveTitle: 'Sync paused: many deletions from another device',
  sendBody: 'This device is about to delete these items from your account:',
  receiveBody: 'Another device deleted these items. They are still on this device:',
  continue: 'Continue',
  keepThem: 'Keep them',
  keepMine: 'Keep mine',
  busy: 'Working...',
};

export const DEFAULT_CONFIRM_DELETES_LABELS: ConfirmDeletesLabels = {
  title: 'Delete {n} items?',
  body: 'This would delete {n} items.',
  confirm: 'Yes, continue',
  cancel: 'Cancel',
};
