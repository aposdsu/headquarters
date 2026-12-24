CREATE TABLE "system_admin_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "system_admin_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "system_admin_sign_in_methods" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system_admin_two_factors" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"set_up_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system_admin_verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system_admins" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"two_factor_enabled" boolean DEFAULT false NOT NULL,
	"added_by_system_admin_id" text,
	"setup_link_hash" text,
	"setup_link_expires_at" timestamp with time zone,
	"last_signed_in_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "user_one_system_admin";--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "actor_name" text;--> statement-breakpoint
ALTER TABLE "system_admin_sessions" ADD CONSTRAINT "system_admin_sessions_user_id_system_admins_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."system_admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_admin_sign_in_methods" ADD CONSTRAINT "system_admin_sign_in_methods_user_id_system_admins_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."system_admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_admin_two_factors" ADD CONSTRAINT "system_admin_two_factors_user_id_system_admins_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."system_admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_admins" ADD CONSTRAINT "system_admins_added_by_system_admin_id_system_admins_id_fk" FOREIGN KEY ("added_by_system_admin_id") REFERENCES "public"."system_admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "system_admin_sessions_user_id_idx" ON "system_admin_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "system_admin_sign_in_methods_user_id_idx" ON "system_admin_sign_in_methods" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "system_admin_two_factors_user_id_idx" ON "system_admin_two_factors" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "system_admin_two_factors_secret_idx" ON "system_admin_two_factors" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "system_admin_verifications_identifier_idx" ON "system_admin_verifications" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "system_admins_email_unique" ON "system_admins" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "system_admins_setup_link_unique" ON "system_admins" USING btree ("setup_link_hash");--> statement-breakpoint
-- The old system admin login (a "user" row marked is_system_admin, never a
-- member) moves to the new tables with its password and two-step sign-in, so
-- it signs in as before, from /system/sign-in. Its sessions end. No member's
-- row is read or changed: a marked row with a member stays where it is.
INSERT INTO "system_admins" ("id", "name", "email", "email_verified", "image", "two_factor_enabled", "last_signed_in_at", "created_at", "updated_at")
  SELECT "u"."id", "u"."email", "u"."email", "u"."email_verified", "u"."image", "u"."two_factor_enabled", "u"."last_signed_in_at", "u"."created_at", "u"."updated_at"
  FROM "user" "u"
  WHERE "u"."is_system_admin"
    AND NOT EXISTS (SELECT 1 FROM "members" "m" WHERE "m"."account_id" = "u"."id");--> statement-breakpoint
INSERT INTO "system_admin_sign_in_methods" ("id", "account_id", "provider_id", "user_id", "password", "created_at", "updated_at")
  SELECT "a"."id", "a"."account_id", "a"."provider_id", "a"."user_id", "a"."password", "a"."created_at", "a"."updated_at"
  FROM "account" "a"
  WHERE "a"."provider_id" = 'credential' AND "a"."user_id" IN (SELECT "id" FROM "system_admins");--> statement-breakpoint
INSERT INTO "system_admin_two_factors" ("id", "secret", "backup_codes", "user_id", "verified", "failed_verification_count", "locked_until", "set_up_at")
  SELECT "t"."id", "t"."secret", "t"."backup_codes", "t"."user_id", "t"."verified", "t"."failed_verification_count", "t"."locked_until", "t"."set_up_at"
  FROM "two_factor" "t"
  WHERE "t"."user_id" IN (SELECT "id" FROM "system_admins");--> statement-breakpoint
DELETE FROM "user" WHERE "id" IN (SELECT "id" FROM "system_admins");--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "is_system_admin";--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_name" CHECK ("audit_log"."actor_name" is null or "audit_log"."actor_kind" = 'system-admin');