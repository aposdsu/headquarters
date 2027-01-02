ALTER TABLE "terms" ADD COLUMN "slug" text;--> statement-breakpoint
-- Each term's current address: its name as a slug, with the start of its id
-- added for a later term whose name reads the same as an older one's.
UPDATE "terms" SET "slug" = "address"
FROM (
  SELECT "id",
    CASE WHEN row_number() OVER (PARTITION BY "plain" ORDER BY "starts_on", "id") = 1
      THEN "plain"
      ELSE "plain" || '-' || substr(replace("id"::text, '-', ''), 1, 8)
    END AS "address"
  FROM (
    SELECT "id", "starts_on",
      trim(both '-' from regexp_replace(lower("name"), '[^a-z0-9]+', '-', 'g')) AS "plain"
    FROM "terms"
  ) AS "named"
) AS "addressed"
WHERE "terms"."id" = "addressed"."id";--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_slug_unique" UNIQUE("slug");
