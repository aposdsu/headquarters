# HQ's data model: Data and API: #139 Shared file list (switch `shared-files`)

Part of [HQ's data model](../../../data-model.md).

#### #139 Shared file list (switch `shared-files`)

- **Tables read:** `shared_files`, `stored_files`.
- **Tables added:** `shared_files.thumbnail_file_id` → stored_files, null (HQ's picture of a PDF's first page); `STORED_FILE_KINDS` gains 'file-thumbnail' (code, in the slice).
- **Server functions** (`shared-files.ts`):
  - `shared-files.rename({ fileId, name })` · manage-shared-files.
  - `shared-files.remove({ fileId })` · manage-shared-files → deletes the row and its thumbnail's stored file; Drive unchanged.
  - `preferences.save` with `shared-files-view` ('list' | 'icons').
- **Queries:** `listSharedFiles(db, { search, kind, sort })` (every member), `sharedFileBySlug(db, slug)` for `?file=`; thumbnails from Google, the stored file, or the link preview image.
- **Routes:** `/files`, `/files?file={slug}` (preview dialog), `/files/manage`.
