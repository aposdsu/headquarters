# HQ's data model: Data and API: #897 The system admin sets the app's name and logo

Part of [HQ's data model](../../../data-model.md).

#### #897 The system admin sets the app's name and logo

- **Settings:** `chapter_settings` key `appName`, the app's whole name (up to 24 characters), read through `appName(settings)`. Without it, a copy that saved its chapter's `name` before reads as "`name` App", and a new copy as "Chapter App", so no migration is needed. `name` stays as the chapter's short name ("APO's app" in an invitation, the blog feed's title). The color and logo are the existing `color` and `logoFileKey` keys, the same values Settings › General changes.
- **Server functions:** `name-and-logo.save({ appName, color, logoFileId? })` and `name-and-logo.startUpload({ size })` · the system admin only, audited. A system admin's logo upload has no `uploaded_by` (they're no member); it's a `stored_files` row with `belongs_to_type` `system-admin` and `belongs_to_id` the system admin's id, and only that system admin can save it. Stored files lists it under Name and logo, locked while it's the logo. The save confirms it, checks it's a 512px PNG and replaces the logo in one transaction (`replaceChapterLogo`, shared with `chapter-settings.setLogo`).
- **Icons:** the letter mark (the name's first character on the color) replaces the HQ monogram in every icon file, and `mark-96.png` is the mark the pages made in advance show. The icons' version changes with the letter, the color and the logo.
- **Pages made in advance:** the sign-in pages stay static. The browser reads the saved name from the install manifest, giving up after a few seconds, and the page mark is the image the icons route draws, so these pages never wake the database. Until the name arrives, or when it can't be read, they show the fallback name.
- **Files and areas:** `server/chapter-settings.ts`, `lib/app-name.ts`, `server/actions/name-and-logo.ts`, `server/actions/chapter-settings.ts`, `server/app-icons.tsx`, `components/logo-mark.tsx`, `components/logo-and-color-fields.tsx`, `components/saved-look.tsx`, `components/saved-name.tsx`, the system admin's Settings, Settings › General, the sign-in pages.
