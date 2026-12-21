# HQ's data model: Data and API: #444 Update members in bulk by importing HQ's member export (switch `invitations`, as the APOonline import)

Part of [HQ's data model](../../../data-model.md).

#### #444 Update members in bulk by importing HQ's member export (switch `invitations`, as the APOonline import)

Officers fill in missing sign-in emails, or fix other details, by downloading HQ's member list, editing it in a spreadsheet and importing it back (Kingsley, 2026-12-17). HQ never asks members for an email, because a member without one can't sign in.

- **Tables read:** `members`, `profile_answers`, `invitations`, `audit_log`.
- **Tables added:** none.
- **Server functions:** a members-import action next to `server/actions/import-people.ts` · manage-the-roster: a preview step that reads the file, matches rows by HQ ID (never by name) and returns every change row by row, flagging a changed sign-in email for a member who has signed in, without saving; and a confirm step that applies them in one transaction with one audit entry, queues the invitation for a member who gained an email, and skips and lists unknown IDs and fields the importer may not edit. Importing the same file twice finds no differences and writes nothing. It never adds a member.
- **Queries:** the members CSV download (`server/members/`) gains the HQ ID column. It's `members.download({ memberIds?, columns? })` · download-csvs, and someone who can open the officer table.
- **Rules:** an empty cell leaves what HQ has. Positions, PNM class and names are never changed from the file. A sign-in email or a member's email needs the same permission as changing it for one member (Force a password reset, or Edit member details).
- **Routes:** `/members/update` ("Update members from HQ's list" in Membership's Import menu), beside the APOonline import at `/members/import`.
