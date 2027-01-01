# HQ's data model: Files

Part of [HQ's data model](../data-model.md).

## 6. Files

Objects HQ keeps in Cloudflare R2, and links it has read.

```mermaid
erDiagram
    members |o--o{ stored_files : uploads
    stored_files |o--o{ event_files : ""
    members ||--o{ link_reads : ""
```

### Tables

**`stored_files`**: one row per object in R2, written when its upload link is made and confirmed when the upload finishes. Key: `key` (unique), `bucket`, `kind` (from `STORED_FILE_KINDS`: profile-photo, announcement-image, description-image, event-file, check-in-photo, task-upload, store-photo, logo, blog-image, blog-public), `size`, `content_type`, `uploaded_by`, `confirmed_at`, `belongs_to_type`/`belongs_to_id` (what it's for, no foreign key), `deleted_at`/`deleted_by`/`delete_reason` (all or none). Delete: soft; the object is deleted from R2, the row stays. Owner: `server/actions/files.ts`.

**`unrecorded_files`**: keys the daily check found in R2 with no `stored_files` row, for the System page.

**`link_previews`**: what HQ read from a pasted link (title, image, site), so the same link isn't read again for a while; `opens_checked_at` when HQ last found it opens for anyone. Primary key `url`. The pictures it shows are kept in R2 as `stored_files` of kind `link-picture` (`server/links/pictures.ts`), read again after 7 days and deleted 30 days after HQ last read them; past 500 MB in all, a new one is shown without being kept.

**`link_reads`**: each link read a member caused, for a per-member limit. Old rows are deleted as new ones are added.

### Actions

- **files** (`files.ts`): `files.request-upload`, `files.confirm-upload`, `files.discard-upload` (the owner's unsaved upload, at once; nothing a saved record or draft uses) · any-member (a later action attaches the file under its own permission); `getTaskFileLink` for a time-limited link to a file sent with a task's form. A page that shows any other file checks who may see it and signs its own link (`signDownload`), and each action that deletes one is its own.
- **upload settings** (`upload-settings.ts`): `system.upload-settings` (system action).
- Landing (#138, `shared-files.ts`, feature `shared-files`, permission manage-shared-files): `shared-files.add`; reads `checkSharedLink`, `turnOnLinkSharing`. An event's minutes (#145, `event-minutes.ts`, feature `minutes`) are links too, kept in `event_minutes`: `events.link-minutes`, `events.unlink-minutes`, `events.turn-on-minutes-sharing`; read `checkMinutesLink`. The Stored files page (#191) is over `stored_files` with no table of its own.
- Telling members (#138): adding tells nobody at once. `shared_files.notice_group_at` is when the adder's hour-long group began and `announced_at` when the file was told of; a `file-added` job, 5 quiet minutes later at the next 15-minute slot, sends one notification per member for the group (`server/shared-files/notices.ts`).
