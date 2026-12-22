# HQ's data model: Data and API: #190 Upload shared files straight to the chapter's Drive (switch `shared-files`)

Part of [HQ's data model](../../../data-model.md).

#### #190 Upload shared files straight to the chapter's Drive (switch `shared-files`)

- **Tables read:** `google_connections`, `chapter_settings`, `shared_files`.
- **Tables added:** `google_connections.account` check adds 'files'; chapter setting keys `filesEmail` (the files account's address) and `sharedFileUploadFolderId`; `shared_files.uploaded` boolean not null default false (HQ made it in Drive, so "Upload a new version" is offered).
- **Server functions:** `startSharedFileUpload({ name, size, contentType })` · manage-shared-files → refuses kinds and sizes outside the list, starts a Drive resumable session as files@ (with the `Origin` header), returns its address, or `not-set-up` (no folder, or the files account isn't connected or is the wrong one) or `google-unavailable`; `shared-files.finish-upload({ driveFileId, name, folderId? })` → takes only a file the files account put in the upload folder, sets "anyone with the link", inserts the `shared_files` row, notifies every member (kind file-added); `cancelSharedFileUpload({ sessionUrl, driveFileId? })` → gives the upload up and moves a finished file that was never in the list to Drive's trash (HQ marks each upload in Drive as started, then as added, in `appProperties`); `newSharedFileVersion({ fileId, name, size, contentType })` → starts a resumable update of an uploaded file's Drive file; `shared-files.new-version({ fileId })` → records it once it's there, no notification. `system.shared-file-upload-folder({ folderId })` → saves the folder the system admin picked, once the files account can read it.
- **Routes:** the "Upload" side of "Add file" on `/files/manage`; `/system/settings/uploads`.
