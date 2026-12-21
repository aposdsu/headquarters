# Advisor email

- Advisor email: one `chapter_settings` row for the whole e2e database, so a test that changes it does so inside `asSystemAdmin` and puts it back (`withoutAdvisor` in `acceptance/system-settings.alone.spec.ts`).
