CREATE TABLE "feature_switch_audience" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"switch_name" text NOT NULL,
	"group_id" uuid,
	"position_id" uuid,
	"account_type_id" uuid,
	"member_id" uuid,
	CONSTRAINT "feature_switch_audience_once" UNIQUE NULLS NOT DISTINCT("switch_name","group_id","position_id","account_type_id","member_id"),
	CONSTRAINT "feature_switch_audience_one_target" CHECK (num_nonnulls("feature_switch_audience"."group_id", "feature_switch_audience"."position_id", "feature_switch_audience"."account_type_id", "feature_switch_audience"."member_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "feature_switch" (
	"name" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"changed_at" timestamp with time zone,
	"changed_by_member_id" uuid,
	CONSTRAINT "feature_switch_state" CHECK ("feature_switch"."state" in ('off', 'some', 'everyone'))
);
--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "is_testers" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "feature_switch_audience" ADD CONSTRAINT "feature_switch_audience_switch_name_feature_switch_name_fk" FOREIGN KEY ("switch_name") REFERENCES "public"."feature_switch"("name") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_switch_audience" ADD CONSTRAINT "feature_switch_audience_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_switch_audience" ADD CONSTRAINT "feature_switch_audience_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_switch_audience" ADD CONSTRAINT "feature_switch_audience_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_switch_audience" ADD CONSTRAINT "feature_switch_audience_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_switch" ADD CONSTRAINT "feature_switch_changed_by_member_id_members_id_fk" FOREIGN KEY ("changed_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "groups_one_testers" ON "groups" USING btree ("is_testers") WHERE "groups"."is_testers";--> statement-breakpoint
-- Added by hand (drizzle-kit can't write data or triggers): the Testers group,
-- the same id everywhere (TESTERS_GROUP_ID), and a rule that it can't be deleted.
INSERT INTO "groups" ("id", "name", "is_testers") VALUES ('7e57e700-0000-4000-8000-000000000001', 'Testers', true);--> statement-breakpoint
CREATE FUNCTION "keep_testers_group"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The Testers group can''t be deleted.';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "groups_keep_testers" BEFORE DELETE ON "groups" FOR EACH ROW WHEN (OLD."is_testers") EXECUTE FUNCTION "keep_testers_group"();
