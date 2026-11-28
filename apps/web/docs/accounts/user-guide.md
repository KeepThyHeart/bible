# Accounts and sync: user guide

**Last verified:** 0235-accounts-ready (2026-11-28)

For people who use the web app and the desktop app. Operators can copy and adapt it for their help pages. The words match the app's Account screens; if your site translates them differently, follow the screen.

## What an account does

An account keeps your notes, highlights, bookmarks and memory progress in step across your devices (other browsers and the desktop app). It is optional: without an account everything stays on this device only.

Your data is encrypted on your device before it is sent. The server stores the scrambled version.

## Creating an account

1. Open Settings, Account, "Create account".
2. Choose how you will sign in. An email is optional.
   - **With an email:** it is used only to verify the address and to send you links when you ask for them (verify, reset, restore). It is the only mail we send. Recovery by email works once the address is verified: until then the mode reads "Recoverable once your email is verified", and an account with only an email shows "Waiting for email verification" and does not sync. If you also chose a username, you can sync right away and the address stays pending until you open the link (use Resend if it did not arrive).
   - **Without an email:** choose a username. It is 3 to 32 characters: a-z, 0-9, dot, underscore or hyphen. **Do not use your real name.** Someone can check whether a username exists, so pick something that is not you. Without an email, your recovery code is the only way back in.
3. Enter a strong password. Use one you use nowhere else.
4. Choose the mode (below) and whether to turn on "Sync my writing".
5. Tick that you accept the terms and meet the age limit.
6. If you gave an email, check your inbox and open the verification link (valid 24 hours).

## Two modes: who can recover your data

Your data is encrypted on your device in both modes.

- **"Encrypted, and we can help you recover it"** (Recoverable). This is the default when you give an email. If you forget your password, you can restore your account with a link sent to your email. Because that is possible, the site operator could in principle read your data, and so could anyone who controls your mailbox. Keep your email account safe.
- **"Encrypted; if you lose your password and recovery code, no one can recover it"** (Only I can unlock). The mode is fixed when there is no email. Nobody but you can open your data.

You can change the mode later under Account, "Mode". Choosing **Only I can unlock** changes your encryption keys and **signs out your other devices**; sign in again on each. It protects what you write from then on. Older versions the server may still hold (the history the server still holds, 30 days unless the operator changed it) stay as they were, so the app offers to clear history as you switch (on by default). Choosing Recoverable again needs a verified email.

## The recovery code

When you sign up you get a recovery code: 8 groups of 4 letters and digits. It is the way back in if you forget your password, in either mode.

- Write it on paper or store it in a password manager. Do it now: it is shown once.
- The app asks you to type a few of its characters to prove you saved it.
- Whoever has the code can open your data, so keep it private.
- If you lose it but are still signed in, make a new one under Account ("New recovery code"). The old one stops working.
- Nobody can look it up for you, including the site operator.

## Sync my writing

Off by default. Your **notes, commentaries you wrote, journal, prayers, note links and bookmarks of notes** stay on this device unless you turn this on. They are encrypted either way. Highlights, other bookmarks, collections, reading plans and Memory always sync.

You can change it under Account, "Sync my writing", on any device. The account shows "N items kept on this device only".

Turning it off asks you to confirm and your password. It removes your notes and the like, and their history, from the server. **Each device keeps its own copy**; nothing is deleted on your devices. Turning it on uploads them again. A few items the app cannot read (for example from a newer version) may stay on the server. If the password check is refused, nothing is removed yet; the server copies are removed on the next sync. If the switch tells you that you are signed out, sign in again and retry.

## Email and username

Under Account, "Email and username":

- **Add or change an email.** Enter it and your password; we send a verification link. Until you open it, nothing changes (the account shows the address as pending, with a Resend button that mails the link again). If the address is already in use, you get a notice mail instead.
- **Remove your email.** You need a username and the mode **Only I can unlock** first. Recovery then works only with your recovery code.
- **Add or change a username**, with your password. If you add a username to an unverified email-only account, the email waits for verification.

## Signing in on another device

Choose "Sign in", enter your email or username and your password. The app downloads your data and decrypts it on the device.

### Remember this device ("Keep me signed in on this device")

Unchecked by default. If you check this box, the app keeps a key in this browser so you do not retype the password after closing it. That is convenient on your own computer. Do not use it on a shared or public computer: anyone who opens the browser can then read your synced data. Leave it unchecked and you sign in again each visit.

## Your devices

Account lists every device that is signed in, with the last time each synced. Remove a device ("Sign out this device") you lost or no longer use: it is signed out and cannot sync again until it signs in with the password. Changing your password or going to Only I can unlock also signs out the other devices.

## Forgotten password

1. Choose "Forgot your password?".
2. **Recoverable:** enter your email or username and choose "Email me a link". Open the link (valid 1 hour) and choose a new password. Your data is restored and you get a new recovery code. You can choose "only set the new password, don't sign in here" if you are on a shared computer. Every other device is signed out, and the app tells you on your next visit that the account was recovered by email. If you did not do it, change your password and the mode now.
3. **Only I can unlock:** enter your email or username with the recovery code and choose a new password. Your data is kept.
4. **No recovery code:** choose "Start over". For an account with an email, the link comes by email; you retype the email and get a fresh, empty account. The old encrypted data on the server is deleted because nobody can unlock it. Devices that are still signed in keep their local copy and upload it again; a device that is signed out and wiped has nothing to upload. You get a new recovery code.

## Recently deleted and note history

Under Account, "Recently deleted", you can see what you deleted in the last **30 days** (the operator can change this), per type, and restore one, several or all. Restoring a note also brings back the links that were deleted with it.

Open a note's history to see its earlier versions, **compare** a version with the current text and **restore** it. A restore is saved as a new edit, so it syncs to your other devices.

History is kept for 30 days (the operator can change this; if history is turned off, Recently deleted, Activity and note history are hidden) and a limited number of versions per note. Very quick edits within about 10 minutes are kept as one version.

You can clear history under Account, "Privacy". It removes the older versions from the server at once.

## Activity and undo

Activity lists what changed, grouped by action: for example "deleted 3 notes". Choose **Undo** on an action to put those items back as they were.

- Items you **changed again afterwards** are skipped and listed, so you do not lose later work. You can choose to undo them anyway.
- Rapid edits within about 10 minutes are combined, so undoing the action goes back to before the burst of edits.
- Known limit: if you change a note and then, within those 10 minutes, change it again by another action (for example adding links), Undo of the second action restores the note to before the first one, so it also brings back the links the first action added. Undo them one at a time from Activity, or restore the version you want from note history.
- The first upload when you sign in ("Initial upload") cannot be undone.
- Undoing many deletions at once asks you to confirm (see the next section).

## When the app pauses a big delete

If a sync would delete a lot at once (more than about 25 items, or more than 10% of one kind), the app pauses and asks. This is a safety net against accidents, such as a wiped device or a bad import.

- **Sending** your deletes to the server: **Continue** sends them. **Keep them** restores the items on this device and does not send the delete.
- **Receiving** deletes from another device: **Continue** applies them. **Keep mine** keeps your items here; they are then sent back so the other devices get them again.

While the app waits, **syncing pauses in both directions** (nothing is sent or received) until you answer. If you did not expect the deletes, choose the "keep" option and look at Activity.

## Automatic backups

The app makes backups on its own, on your device:

- before the first sync after you sign in,
- before it applies a large change from another device, and
- once a day while you are signed in (checked at start and every 6 hours).

It keeps the newest 7 daily and 5 of the others. They are removed when you sign out and wipe the device, and when you delete the account.

- **Desktop:** in the app's data folder, `<userData>/backups/auto`. Account has an "Open folder" button.
- **Web:** under Settings, Account, "Backups on this device" lists them, each with a **Download** button. The web app cannot restore one itself; use the file with the desktop app or ask the operator for help.

## Signing out

You choose whether to keep this device's local data or wipe it. Wipe on devices that are not yours. Wiping removes the local copy only; your data is still on the server and your other devices.

Signed-out use of the desktop app has **no local trash or history yet**: Recently deleted and history work only while you are signed in.

## Download or delete

Account, "Privacy": download everything the server holds about you as a file, or delete the account permanently (asks for your password). Deleting cannot be undone and also removes the history and the automatic backups.

## What the web app cannot promise

The web page's code comes from the server you visit each time. End-to-end encryption here protects your data from the server's database and from anyone who steals a backup or watches the connection. It cannot protect you if the site itself were to serve you altered code. If that matters to you, use the desktop app, which you install once from a signed download. Choose a site and operator you trust.

Also remember:

- In Recoverable mode the operator could in principle read your data. Choose Only I can unlock if that is not acceptable.
- The server does not keep your email or username in readable form. It still sees when you sync and how much.
- A weak password weakens everything. Without the operator's secret nobody can test guesses against a stolen database, but with it they could.
- If you use Only I can unlock and lose both the password and the recovery code, your synced data is gone for good.
