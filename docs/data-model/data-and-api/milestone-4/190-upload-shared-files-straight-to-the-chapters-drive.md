# HQ's data model: Data and API: #190 Upload shared files straight to the chapter's Drive (switch `shared-files`)

Part of [HQ's data model](../../../data-model.md).

#### #190 Upload shared files straight to the chapter's Drive (switch `shared-files`)

- **Tables read:** `google_connections`, `chapter_settings`, `shared_files`.
- **Tables added:** `google_connections.account` check adds 'files'; chapter setting key `sharedFileUploadFolderId`; `shared_files.uploaded` boolean not null default false (HQ made it in Drive, so "Upload a new version" is offered).
- **Server functions:** `shared-files.start-upload({ name, size, contentType })` · manage-shared-files → refuses kinds and sizes outside the list, starts a Drive resumable session as files@ (with the `Origin` header), returns its address; `shared-files.finish-upload({ driveFileId, name })` → sets "anyone with the link", inserts the `shared_files` row, notifies every member (kind file-added); `shared-files.cancel-upload({ driveFileId? , sessionUrl })` → deletes the half-made file; `shared-files.new-version({ fileId, ... })` → a resumable update of the same Drive file, no notification. `system.upload-settings` gains the folder.
- **Routes:** the "Upload" side of "Add file" on `/files/manage`; `/system/settings/uploads`.
