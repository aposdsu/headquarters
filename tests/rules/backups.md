# Backups

- Backups: the backup tests (`acceptance/backup-*.test.ts`) need bash, gpg, pg_dump, pg_restore, psql and a Postgres server; they skip locally without them and fail when `CI` is set. **Manual check (can't be automated):** in Cloudflare, open the backup bucket's Settings, then Object lifecycle rules, and confirm a rule deletes objects 30 days after upload. Write what you saw in the pull request.
