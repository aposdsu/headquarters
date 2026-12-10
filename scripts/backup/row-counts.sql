-- Every table's row count, one "schema.table<TAB>count" line each. make.sh
-- saves it with each backup and restore.sh compares it after a restore.
select format('%I.%I', schemaname, relname) || E'\t' ||
  (xpath('/row/n/text()', query_to_xml(
    format('select count(*) as n from %I.%I', schemaname, relname),
    false, true, '')))[1]::text
from pg_stat_user_tables;
