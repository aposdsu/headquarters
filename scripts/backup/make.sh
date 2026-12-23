#!/usr/bin/env bash
# Makes one encrypted backup of the database at DATABASE_URL: a pg_dump plus
# every table's row count, so a restore can be checked. Encrypted with
# BACKUP_PASSPHRASE. The nightly workflow runs it (.github/workflows/backup.yml).
#
#   DATABASE_URL=... BACKUP_PASSPHRASE=... scripts/backup/make.sh <out-file>
set -euo pipefail
out="${1:?Usage: make.sh <out-file>}"
: "${DATABASE_URL:?Set DATABASE_URL}" "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
here="$(dirname "$0")"
source "$here/address.sh"

# GitHub Actions logs are public, and the tools' errors can show the
# database's address, so there they're hidden and only our message shows.
exec 3>&2
if [ -n "${GITHUB_ACTIONS:-}" ]; then exec 2>/dev/null; fi
fail() { echo "$1" >&3; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# ponytail: counted just before the dump, not in its snapshot, so a write in
# between makes the restore check report a difference. Use pg_dump --snapshot
# if that ever happens at 2 am.
psql "$DATABASE_URL" -XAtq -v ON_ERROR_STOP=1 -f "$here/row-counts.sql" \
  >"$work/row-counts.tsv" || fail "Couldn't count the database's rows."
pg_dump --format=custom --no-owner --no-acl --file="$work/db.dump" \
  --dbname="$DATABASE_URL" || fail "Couldn't dump the database."
tar -C "$work" -cf - db.dump row-counts.tsv |
  gpg --batch --yes --quiet --no-symkey-cache --pinentry-mode loopback \
    --passphrase-file <(printf '%s' "$BACKUP_PASSPHRASE") \
    --symmetric --cipher-algo AES256 --output "$out" ||
  fail "Couldn't encrypt the backup."
