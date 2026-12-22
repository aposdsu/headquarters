# Event minutes

- Event minutes: a test that counts who was told uses a meeting only its own account type can see (`makeMeeting` in `event-minutes-helpers.ts`), and an end-to-end test reads only its own members' notifications, never the number in the toast or the dialog, because everyone who can edit any event can see it and other specs add such members.
- Event minutes: test Docs sit in a shared drive (`driveDoc`), so only a test about a file in someone's own Drive needs the chapter's Workspace domain.
- Event minutes: an exact audience includes whoever made the meeting's requirement, because that member edits its calendar and so sees the meeting, restricted or not.
