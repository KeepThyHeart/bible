# Accounts & Sync (desktop)

**Last verified:** 0235-accounts-ready (2026-11-28)

Optional accounts with end-to-end encrypted sync of personal content (notes, highlights, bookmarks, study data, `.bn` file notes and opted-in extension data) between devices. The server only ever sees ciphertext. The protocol, record codecs, merge rules and crypto live in core: [Sync contracts](../../../../packages/core/docs/features/sync-contracts.md) and [Extension sync](../../../../packages/core/docs/features/extension-sync.md). This page covers what the desktop app adds. The feature is off by default and invisible until its flag is on.

## Files

### Main process: module

| File | Description |
|---|---|
| `electron/modules/accounts/manifest.ts` | Main-process manifest (`id: 'accounts'`, `flag: 'accounts'`, desktop only, activates on `onStartupFinished`). Data only |
| `electron/modules/accounts/index.ts` | Registers one `module:accounts:<method>` IPC handler per `AccountsApi` method and pushes `statusChanged`. Loads the sync stack lazily (first call, or a timer 5 s after launch that resumes a signed-in account). Pauses the engine before a backup restore and restarts it after |
| `electron/modules/accounts/service.ts` | The real wiring: safeStorage, the shared user DB, the network gateway, the Argon2 worker, the module-reference resolver, save dialogs, the extension opt-in predicate |
| `electron/modules/accounts/types.ts` | `AccountsApi`, `AccountsEvents`, `AccountsFailure` tokens and `DesktopSyncSettings` shared with the renderer |
| `electron/modules/accounts/accounts.test.ts` | Module tests |

### Main process: sync services

| File | Description |
|---|---|
| `electron/services/sync/DesktopSyncService.ts` | The brain, free of Electron imports (everything arrives through `DesktopSyncDeps`). One `AccountClient` per server URL; on unlock it installs the change tracker on the user DB and starts a `SyncEngine` with the core codecs plus the `.bn` adapter (`syncWritingDefault: false`, `onBackup` wired to the automatic backups). Sign-in, sign-up, recovery, password change, key rotation, devices, delete account, server export; 0235: identity, mode, Sync my writing, brake actions, history calls (delegated to core `HistoryClient`), automatic backups. `toAccountsError` maps failures to tokens |
| `electron/services/sync/syncSettings.ts` | Non-secret settings file and `normalizeServerUrl` |
| `electron/services/sync/SafeStorageSecretStore.ts` | Keys and token encrypted with Electron `safeStorage`; refuses weak backends |
| `electron/services/sync/gatewayFetch.ts` | A `fetch` over `NetworkGateway.fetchBuffered` for the sync client |
| `electron/services/sync/scheduler.ts` | Engine timers (interval, resume, back online) and the 10 s local-change poller |
| `electron/services/sync/BnFileSyncAdapter.ts` | Syncs `.bn` file notes as `bn.file` records |
| `electron/services/sync/moduleRefResolver.ts` | Local module install id to portable module reference (the module abbreviation) and back |
| `electron/services/sync/__tests__/` | Tests for the above |

### Renderer

| File | Description |
|---|---|
| `src/ui/modules/accounts/manifest.ts`, `module.ts` | Renderer module manifest (flag `accounts`) and registration; contributes the Preferences section "Account & sync" (order 27) |
| `src/ui/modules/accounts/AccountSection.tsx` | The Preferences UI: server URL, sign up, sign in, unlock, recovery, devices, password, sign out, delete, export |
| `src/ui/modules/accounts/useAccountsStore.ts`, `accountsClient.ts` | Zustand store and the typed IPC client |
| `src/ui/modules/accounts/binding.ts`, `commands.ts`, `errors.ts`, `glyph.ts`, `labels.ts` | Status bar binding, commands, error-token messages, icon and labels |
| `src/ui/modules/accounts/AccountSection.test.tsx`, `accountsModule.test.ts` | Component and module tests |

## The flag

`accounts` is off by default and `requires` `localUserDb` (declared in `packages/core/src/Settings/FeatureFlags.ts`), so both must be on. With the flag off the module registers nothing and no sync code is loaded.

- **Main process:** `VITE_KTH_FLAGS=localUserDb,accounts` at build time bakes the flags in (`__BIBLE_BUILD_FLAGS__` in `electron.vite.config.ts`; packaged builds too), and in a development run the `KTH_FLAGS` environment variable, for example `KTH_FLAGS=localUserDb,accounts` (ignored in a packaged app; `electron/modules/mainModules.ts`). So one `VITE_KTH_FLAGS` build switches both processes on for a test build.
- **Renderer:** `VITE_KTH_FLAGS=localUserDb,accounts` baked into a demo or e2e build, or in a development build `localStorage['kth.flags'] = 'localUserDb,accounts'` (`src/ui/settings/featureFlags.ts`). Dev overrides are ignored in production builds.

Enable both sides, or the renderer shows no section while the main process serves it (or the reverse).

## Settings file

`<userData>/sync/accounts.json`, written atomically (temp file and rename) with mode 0600, in a 0700 folder. Fields:

| Field | Meaning |
|---|---|
| `v` | Always 1 |
| `serverUrl` | The sync server; `''` until set |
| `askPasswordEachLaunch` | Keep keys in memory only (see below) |
| `deviceId` | 16 lowercase hex characters, made once on first read and never changed |
| `email` | The remembered sign-in login, or null (an email or a username: whatever the user signed in with; the display email comes from `profile()`) |
| `signedIn` | Lets a launch show "locked" when the keys are not available |

No key, password or token is ever stored here. A damaged file is replaced by defaults with a new device id. Sibling files: `<userData>/sync/bn-state.json` (the `.bn` scan state, removed on sign-out) and `<userData>/secrets/sync-sync.unlocked.enc`, `sync-sync.token.enc` (the encrypted secrets).

## Keyring, weak stores, "ask for password each launch"

The unlocked keys and the session token are encrypted with Electron `safeStorage` (Keychain, DPAPI, libsecret or kwallet) and written with mode 0600. Nothing is ever written as plaintext.

- If the OS cannot encrypt, or on Linux the backend is `basic_text` (obfuscation only, reported as `secretStoreWeak`), the persistent store is not used: keys live in memory and every launch starts **locked**.
- The person can also choose **ask for the password at each launch** (`askPasswordEachLaunch`, set from the sign-in "remember" box or `setAskPasswordEachLaunch`). Same behaviour: memory only.
- A locked app shows an unlock prompt; `unlock({ password })` signs in again with the remembered email and the sync engine starts. Until then local editing works and nothing syncs.

## "Allow web requests"

Every server call goes through the network gateway (`gatewayFetch.ts`), which honours the app-wide **Allow web requests** switch. With it off, account actions fail with the network-blocked error (not "offline") and the engine does not sync; the settings reply carries `networkAllowed` so the UI can say so. Redirects are refused, so a key or token is never re-sent elsewhere, and responses are capped at 24 MiB.

## Server URL rules

`normalizeServerUrl` accepts `https:` URLs, and `http:` only for `localhost`, `127.0.0.1` and `[::1]`. No credentials, query or fragment, at most 2048 characters. The trailing slash is dropped. An empty string means "no server". The URL cannot be changed while signed in.

## Sign out and delete on desktop

Desktop never wipes the person's data. **Sign out** (with or without "wipe local") stops the engine, removes the change-tracking triggers and `sync_*` bookkeeping tables from the user database, deletes the `.bn` scan state and the stored secrets, and clears `signedIn` and `email`. Notes, highlights and the rest, and all `.bn` files, stay exactly as they are. **Delete account** removes the account and its data on the server (password required); the local bookkeeping and notes are likewise kept. Signing in again to the same or another account re-uploads what is on the device.

## `.bn` file notes

`BnFileSyncAdapter` syncs the notes folder's `.bn` files (hidden files, `.bak` history and temp files never sync). Each file is a `bn.file` record `{ path, bn, mtime }` keyed by its relative path, so two devices agree on a path regardless of case or Unicode form. Local changes are found by comparing mtime and size, then hashing. A file whose record would exceed the 1 MiB record limit is skipped with a `too-large` warning (shown under `bnWarnings` in the settings reply); invalid JSON and unreadable files are skipped too. Remote writes land after the database transaction commits; a remote delete renames the file to `<name>.bn.deleted-<date>.bak`, and a conflict keeps the loser as `<name> (conflicted copy YYYY-MM-DD).bn`.

## Extension key-value opt-in

Only an extension's key-value rows (`extension_storage`) sync, and only when its manifest sets `userData.sync: true` and it is enabled (`kvSyncOptIn` in `electron/main.ts`, passed to `createCoreCodecs({ extKvSyncs })`). Rows of other extensions never reach the server. See [Extension sync](../../../../packages/core/docs/features/extension-sync.md).

## What the user sees (0235)

Checked against the renderer panels and the en strings in task 0235.

- **Email is optional; a username works too.** Sign-up takes an optional email and an optional username (at least one; the server may refuse username-only). Sign-in has one field, "Email or username" (a value with `@` is an email). Usernames are 3 to 32 characters of `a-z 0-9 . _ -`. Without an email there is no email recovery: only the recovery code can recover the account (the sign-up form says so). A username-only account syncs at once; an email-only account must verify its address first. Add, change or remove the email, and set the username, from the account panel (password asked).
- **Two modes.** *Recoverable* ("Encrypted, and we can help you recover it"): the account key is also wrapped for the server's escrow key, so a verified-email link can restore the account (and the operator could technically read the data). *Only I can unlock*: no escrow; with a lost password and recovery code nobody can recover it. The default is Recoverable when an email is given and the server offers escrow; the sign-up checkbox "Only I can unlock" is locked on when there is no email or no escrow. Switching is in the account panel with the password; going to Only I can unlock signs out the other devices, shows a new recovery code, and offers "also clear server history" (default on). The reset link from the email opens a web page; in the app, "I have a reset link" takes the pasted link (or its code) and offers restore (Recoverable) or start over (Only I can unlock). A "recovered by email on ..." notice shows until dismissed. A key rotation the operator recommends (`rotateRecommended`) shows a prompt. The mode reads "Recoverable once your email is verified" while the email is unverified (the server reports `mode` recoverable whenever a wrap is stored, plus `escrowStored`). A username sign-up with an email keeps it pending until verified; Resend posts `account/email/resend {email}`. An email-only account that is not verified shows "Waiting for email verification", not a sync error. A 401 during the Sync my writing switch means signed out; a refused purge (403) leaves the server copies, removed on the next sync.
- **Sync my writing: off by default.** Notes, `.bn` file notes, journal and prayer entries stay on the device unless the switch is on; highlights, bookmarks, reading plans and Memory always sync (the writing category list is in [Sync contracts](../../../../packages/core/docs/features/sync-contracts.md)). Turning it off asks for the password and removes the server copies and their history; each device keeps its own. The panel shows "N items kept on this device only" while off. Turning it on uploads them as one "Initial upload".
- **Recently deleted.** Lists deletions held on the server for the history period (`historyDays` from the server, 30 by default; the screen is hidden when it is 0), with Restore (a note brings back its links). Needs a signed-in, synced account.
- **Note history.** Previous versions of a note with a line diff against the current one and Restore this version.
- **Activity.** Recent changes grouped by action and device, each with Undo (confirmation when it would delete many items; items edited later are skipped unless forced). The first upload is shown as "Initial upload" and cannot be undone.
- **The brake banner.** When one sync would delete more than 25 items, or at least 5 and over 10 % of a kind, sync pauses and a banner asks. Sending side: *Send the deletes* (confirm) or *Keep deleted items* (restore them from their last synced copy). Receiving side: *Apply the deletes* (confirm) or *Keep mine* (the page applies, but your copies stay and sync back). A backup is made first when the receiving side trips (verify banner wording).
- **Automatic backups.** Plain zips (no password; the folder is in the user's own profile; extension data is included) in `<userData>/backups/auto/`, named `kth-auto-daily-*` or `kth-auto-event-*`. One daily backup at launch and every 6 hours while signed in when the newest daily is over 24 hours old; one event backup before the first sync of a new account and when the receive brake trips. The newest 7 daily and 5 event ones are kept. Sign out with "wipe local", and account deletion, remove them. A failed backup shows a warning (`backup_failed`) and never blocks sync. **Open backups folder** in the account panel opens the folder (verify placement). Restoring one uses the normal Backup & Restore flow ([Backup & Restore](backup-restore.md)).
- **Deferred:** Recently deleted, note history and Activity come from the server's history, so they work only while signed in. A local 30-day trash for signed-out users is a follow-up task (the change tracker is removed on sign-out, so it needs its own triggers, storage and UI).

### Main-process API (0235)

`AccountsApi` (`electron/modules/accounts/types.ts`) gains `profile`, `addOrChangeEmail`, `removeEmail`, `setUsername`, `mode`, `setMode` (returns a new recovery code when going private), `deleteHistory`, `resetMode`, `restoreWithEmailLink`, `startOver`, `getSyncWriting`, `setSyncWriting` (password needed to turn off), `confirmDeletes`, `keepMine`, `keepDeleted`, `historyDeleted`, `historyVersions`, `historyActivity`, `historyRestore`, `historyRestoreVersion`, `historyUndo` and `openBackupsFolder`. The status carries `paused`, `localOnly` and `warning` from core. Failure tokens add `conflict_username`, `invalid_username`, `invalid_email`, `identifier_required`, `escrow_unavailable`, `not_idle`, `system_batch`, `unknown_batch`, `history_failed`, `password_required`.

## Gotchas

- **Backup restore pauses sync**: the module waits for a running sync, restores, then resumes. A merge or replace restore on a synced database keeps record identities when the backup is from the same account, and falls back to plain 1.0 behaviour otherwise ([Backup & Restore](backup-restore.md)).
- **Module references are portable abbreviations**: highlights and similar rows refer to a Bible module by its abbreviation on the wire; a module that is not installed here leaves the record opaque until it is.
- **No global `fetch` in `electron/**`**: sync talks to the server only through the gateway adapter.
