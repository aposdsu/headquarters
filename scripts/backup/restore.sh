#!/usr/bin/env bash
# Restores a backup made by make.sh into an empty database, then checks every
# table has the row count the database had when the backup was made.
# BACKUP_PASSPHRASE is the one the backup was encrypted with.
#
#   BACKUP_PASSPHRASE=... scripts/backup/restore.sh <backup-file> <empty-database-url>
set -euo pipefail
in="${1:?Usage: restore.sh <backup-file> <empty-database-url>}"
target="${2:?Usage: restore.sh <backup-file> <empty-database-url>}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
here="$(dirname "$0")"

# As in make.sh: in GitHub Actions only our own messages reach the log.
exec 3>&2
if [ -n "${GITHUB_ACTIONS:-}" ]; then exec 2>/dev/null; fi
fail() { echo "$1" >&3; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

gpg --batch --quiet --no-symkey-cache --pinentry-mode loopback \
  --passphrase-file <(printf '%s' "$BACKUP_PASSPHRASE") --decrypt "$in" |
  tar -C "$work" -xf - ||
  fail "Couldn't decrypt the backup. Check BACKUP_PASSPHRASE."
pg_restore --no-owner --no-acl --exit-on-error --dbname="$target" \
  "$work/db.dump" || fail "Couldn't restore into the database."
psql "$target" -XAtq -v ON_ERROR_STOP=1 -f "$here/row-counts.sql" \
  >"$work/restored.tsv" || fail "Couldn't count the restored database's rows."

# A line in only one of the two lists is a table whose count differs. Only
# the table names are printed: the counts are the chapter's data.
differ="$(LC_ALL=C sort "$work/row-counts.tsv" "$work/restored.tsv" |
  uniq -u | cut -f1 | LC_ALL=C sort -u | paste -sd ' ' -)"
if [ -n "$differ" ]; then fail "Row counts differ from the backup's in: $differ"; fi
echo "Row counts match the database's at backup time ($(wc -l <"$work/restored.tsv" | tr -d ' ') tables)."
