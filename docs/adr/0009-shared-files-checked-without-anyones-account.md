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
- If the Drive API turns out not to accept an API key for this, the check runs as `services@hq.aposdsu.org`, the chapter account behind HQ's services, with read-only access to file details and never contents (`drive.metadata.readonly`). That sign-in can't reach anything else the account owns, such as Vercel, the database or billing. The account is internal, so Google doesn't review it. The first shared-file ticket settles which one works, and the backup is built only if it's needed (the client's decision, 2026-12-03: `calendar@` stays for calendars only).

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
