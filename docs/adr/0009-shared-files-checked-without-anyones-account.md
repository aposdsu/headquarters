# Shared files: picked with a short-lived permission, checked without anyone's account

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review
- **Date:** 2026-12-02

## In plain English

Officers add a shared file with Google's own file picker, signing in with their chapter Google account. HQ checks the file once, then forgets that officer's Google permission. Every morning HQ checks each file the way a member's browser would, without using anyone's account. So a file never breaks because the officer who added it graduated or disconnected their account.

## Context

- The brief planned for each officer to connect their chapter Google account once, and for the daily check to read each file through the account of whoever added it. So when that person leaves, HQ can no longer check their files.
- The `drive.file` permission covers files a person picks with the picker. With it, HQ can read the file's details, and its sharing settings if that person is allowed to share the file.
- A file whose link sharing is turned off, or that is deleted for good, answers "not found". A trashed file stays reachable for people it was shared with until it's deleted for good, 30 days later. Files reached only through "anyone with the link" sometimes need a resource key with each request.
- Google's credentials guide gives files shared with "anyone with the link" as the example of public data an API key can read. The Drive API's own pages don't confirm it.

## Decision

### Adding a file

- The picker runs in the browser and asks Google for a short-lived `drive.file` permission through the internal project (see "How HQ signs in to Google"). Only the chapter's own Workspace accounts can sign in there, which also enforces "never a personal Drive".
- Google remembers the officer's consent, so after the first time, adding a file takes one click.
- HQ checks the file once with that short-lived permission:
  - The chapter's domain owns it, or it's in one of the chapter's shared drives.
  - Anyone with the link can open it.
  - If either isn't true, HQ says what to change. If the officer isn't allowed to see the sharing settings, HQ asks them to have the owner share it.
- HQ saves the file's id, resource key, name, last-updated date, who added it and when. It doesn't keep the officer's Google permission.
- The account-page step "connect your chapter Google account" goes away.

### The daily check

- HQ asks Google for each file using the internal project's API key and the file's resource key, which is exactly what a member's browser can see.
- "Not found" or "in the trash" marks the file "No longer available".
- No backup is built (the client's decision, 2026-12-03). The first shared-file ticket tests whether the Drive API accepts an API key for this. If it doesn't, the daily check is switched off and the tech lead brings it to the client, and the fix is a new chapter account used only for this check. No existing account (`notifications@`, `calendar@` or `services@`) is given Drive access.

### Who hears about it

- The person who added the file is notified.
- If they've left the chapter, the people who can manage shared files are notified instead.

### Who can add files (client design, 2026-12-03)

- Only a member holding a position that has its own chapter Google account (a position account, such as `leadership@aposdsu.org`) can add files, on top of the "manage shared files" permission.
- The picker's sign-in asks Google for the signed-in address as well as the file. HQ accepts the file only if that address is the account of a position the member holds right now. The address is read once and not kept.
- Position accounts change hands at each transition, so files stay with the position, and outgoing holders lose the ability to add files the moment the transition completes.

### Meeting minutes

- Minutes are a Google Doc from the chapter's Drive, picked with the same file picker and accepted by the same rules (client answer to question 15, 2026-12-03).
- The daily check also reads each linked Doc's last-modified date. When it has changed, whoever can see the meeting is notified that the minutes were updated.

## Consequences

- Shared files keep working after the person who added them leaves.
- HQ stores no officer's Google token for files.
- The brief changes in two places: no "connect your chapter account" step on the account page, and the daily check no longer depends on who added the file.

## Sources

- [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [permissions.list](https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/list), [files resource](https://developers.google.com/workspace/drive/api/reference/rest/v3/files)
- [Resource keys](https://developers.google.com/workspace/drive/api/guides/resource-keys), [Drive API errors](https://developers.google.com/workspace/drive/api/guides/handle-errors), [trash and delete](https://support.google.com/drive/answer/2375102)
- [Credentials and API keys](https://developers.google.com/workspace/guides/create-credentials)
- [Google Picker](https://developers.google.com/workspace/drive/picker/guides/overview)

## Update, 2026-12-08: uploading from HQ

The client decided that officers can upload a shared file straight from HQ, for launch, so they no longer have to put it in Drive first. Reviewed by the tech lead; it follows "How HQ signs in to Google" (ADR 0006).

- **Who uploads:** HQ, as its own chapter account `files@app.aposdsu.org`, created only for this. It's a member (Content manager) of a chapter shared drive, so uploaded files belong to the chapter, not to an account. No other HQ account (`notifications@`, `calendar@`, `services@`) gets Drive access. No domain-wide delegation.
- **Permission:** `drive.file` only, through the internal project. It covers only files and folders HQ created or someone picked for it, so HQ can't see the rest of the chapter's Drive.
- **Where files go:** a folder named "HQ shared files". `drive.file` probably can't write into a folder HQ didn't create or wasn't given, so the first shared-file upload ticket checks which works: HQ creating the folder itself in the shared drive, or the system admin picking the folder once with Google's picker signed in as `files@` (the "Shared file uploads" section in System admin settings). HQ saves the folder's id.
- **Upload path:** HQ's server starts a resumable upload session with Google, sending an `Origin` header that matches HQ's address, and hands the session address to the browser, which sends the file straight to Google. Big files never pass through Vercel, so its request-size limit doesn't apply. HQ then sets "anyone with the link can view" and saves the file's id, resource key, name and details, as for a picked file.
- **New versions** replace the file's content in place, so its link keeps working. **Removing** from the list leaves the file in the folder.
- **Picking a file still works** as above, and when its link sharing is off HQ offers to turn it on with the officer's short-lived permission instead of sending them to Drive. Google refuses when that officer may not change the file's sharing; then HQ asks them to have the owner do it.
- **Needs:** the chapter's Workspace must allow link sharing outside the domain (shared files already relies on this). The daily check is unchanged.
- **What stays in Cloudflare R2:** profile photos, check-in photos, event files and task uploads, because each is seen only by some members and "anyone with the link" can't promise that.

## Update, 2026-12-08: adding by link

The client decided that adding a file opens one "Add file" dialog: upload (the default) or attach a link, one or the other. This changes "Adding a file" above:

- **Any public link is allowed,** from the chapter's Drive or anywhere else (Dropbox, Canva, OneDrive, a website). Before "Add file" turns on, HQ checks the link opens for anyone without signing in, using the safe link reader (the link previews ticket: http and https only, no private addresses, 5 seconds, no cookies).
- **The owner check becomes a warning.** A Drive file outside the chapter's Drive is accepted with "This file isn't in the chapter's Drive. If its owner deletes it or stops sharing it, it stops opening." The account check (picked as a position account you hold) applies only to "Choose from Google Drive", which still needs a position account.
- **Link sharing:** for a Drive file the officer picked, HQ still offers "Turn on link sharing".
- **The daily check** covers linked files too: a link that stops opening is marked "No longer available", as for picked files.
- **Previews:** Shared files shows thumbnails and an in-app preview (Google's viewer for Drive files and PDFs, the image for images, the link card for web pages), read the same way members' browsers would.

## Update, 2026-12-21: "not found" is checked twice

Building the daily check (#144) changed one rule in "The daily check" above. Google gives an API key that doesn't work the same "not found" as a file that's gone, so trusting that answer alone could mark every shared file in one morning.

- **"In the trash"** still marks the file "No longer available" on its own.
- **"Not found"** marks it only when the file's own page doesn't open for a stranger either.
- **If the page still opens,** the file stays as it was and error tracking is told, because the API key may not work. If the page doesn't answer, the file stays as it was too.
- **A link outside Google Drive** whose site can't be reached stays as it was. HQ can't tell a domain that's gone from a site that's down.

## Update, 2026-12-22: minutes are linked without a position account

The client decided on 2026-12-17 that whoever may link minutes can use any Google Doc in the chapter's Drive that anyone with the link can open. This changes "Meeting minutes" above (#145):

- **Pasting a link needs no position account.** "Choose from Google Drive" still does, as for shared files.
- **HQ reads the Doc with its API key,** so it can't ask which shared drives are the chapter's. A Doc in any shared drive is accepted. Telling them apart would need another Google permission, and only people who run the event, can edit it or manage shared files can link one.
- **When a Doc stops opening,** whoever linked it is told. Once they've left the chapter, or can't link that event's minutes anymore, the people who manage shared files and can see the event are told instead.
