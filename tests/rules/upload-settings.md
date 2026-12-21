# Upload settings

- Upload settings: one set for the whole e2e database. A spec that expects the starting values imports `test` from `acceptance/upload-settings-helpers.ts`, and a test that changes them holds `holdUploadSettings`, puts them back and goes in an `.alone.spec.ts` file.
