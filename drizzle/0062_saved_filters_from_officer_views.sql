-- Each officer's saved filters move from a list inside their table view to rows
-- of their own, so a group email can point at one. An entry with no name, or no
-- filter object, is left behind, and when one officer has two names that are
-- the same ignoring case, the first is kept.
INSERT INTO "saved_filters" ("member_id", "name", "filter")
SELECT "member_id", "name", "filter"
FROM (
	SELECT
		v."member_id" AS "member_id",
		btrim(e."entry" ->> 'name') AS "name",
		e."entry" -> 'filter' AS "filter",
		row_number() OVER (
			PARTITION BY v."member_id", lower(btrim(e."entry" ->> 'name'))
			ORDER BY e."ord"
		) AS "nth"
	FROM "officer_table_views" v
	CROSS JOIN LATERAL jsonb_array_elements(
		CASE WHEN jsonb_typeof(v."filters") = 'array' THEN v."filters" ELSE '[]'::jsonb END
	) WITH ORDINALITY AS e("entry", "ord")
	WHERE jsonb_typeof(e."entry") = 'object'
		AND jsonb_typeof(e."entry" -> 'name') = 'string'
		AND btrim(e."entry" ->> 'name') <> ''
		AND jsonb_typeof(e."entry" -> 'filter') = 'object'
) AS "kept"
WHERE "nth" = 1
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "officer_table_views" DROP COLUMN "filters";
