# HQ's data model: Data and API: #144 Daily shared-file check (switch `shared-files`)

Part of [HQ's data model](../../../data-model.md).

#### #144 Daily shared-file check (switch `shared-files`)

- **Tables read:** `shared_files`, `event_minutes`, `google_connections`.
- **Tables added:** `shared_files.unavailable_at`, `shared_files.checked_at` timestamptz.
- **Jobs:** a daily sweep step checks each shared file and each minutes link (#145) with the one link check (shared piece F): Drive files by API key and resource key, other links through the safe link reader. Marks or clears `unavailable_at`; notifies the adder (kind file-stopped-opening), or everyone with manage-shared-files when the adder is removed. Google down: nothing marked, error to Sentry.
- **Routes:** none new.
