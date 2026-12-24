ALTER TABLE "terms" ADD COLUMN "requirements_start_on" date;--> statement-breakpoint
-- A term that has already begun was measured from its first day, and still is.
-- One that hasn't begun waits for its officers to choose the day.
UPDATE "terms" SET "requirements_start_on" = "starts_on"
WHERE "starts_on" <= (now() AT TIME ZONE coalesce(
	(SELECT "value" FROM "chapter_settings" WHERE "name" = 'timeZone'),
	'UTC'
))::date;
