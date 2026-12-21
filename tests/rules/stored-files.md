# Stored files

- Stored files: the stored files, the daily check's files with no record and the backups table are shared by the whole run, so a test seeds files whose key and name hold a tag of its own, finds its rows by searching for the tag, takes them away at the end (`stored-files-helpers.ts`), and takes the System page lock (`shared`) when it counts or clears the shared lists. The current logo is chapter-wide, so its test is `stored-files.alone.spec.ts`.
