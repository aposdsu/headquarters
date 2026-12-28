-- Only system admins open the system admin area now, so the two grants a
-- system admin could give an admin ("see the System page" and "change feature
-- switches") go, with every one already given. Each grant removed is written
-- to the audit log first, naming the member, so what was taken away stays on
-- record after the table is gone.
INSERT INTO "audit_log" ("actor_kind", "action", "summary", "record_type", "record_id", "record_name")
  SELECT 'developer',
    CASE "g"."permission"
      WHEN 'see-the-system-page' THEN 'system-page.disallow'
      ELSE 'feature-switches.disallow'
    END,
    CASE "g"."permission"
      WHEN 'see-the-system-page' THEN 'Took away their System page access, since only system admins open the System page now'
      WHEN 'change-feature-switches' THEN 'Took away their permission to change feature switches, since only system admins change them now'
      ELSE 'Removed what a system admin gave them: ' || "g"."permission"
    END,
    'member',
    "g"."member_id"::text,
    btrim(coalesce(nullif(btrim("m"."preferred_first_name"), ''), btrim("m"."first_name")) || ' ' || btrim("m"."last_name"))
  FROM "system_grants" "g"
  JOIN "members" "m" ON "m"."id" = "g"."member_id"
  ORDER BY "g"."granted_at", "g"."member_id", "g"."permission";--> statement-breakpoint
DROP TABLE "system_grants" CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "admin_by_system_admin" text;
