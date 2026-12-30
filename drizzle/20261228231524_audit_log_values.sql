CREATE TABLE "system_admin_preferences" (
	"system_admin_id" text NOT NULL,
	"name" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_admin_preferences_system_admin_id_name_pk" PRIMARY KEY("system_admin_id","name")
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "actor_role" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "verb" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "field" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "before" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "after" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "withheld" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "system_admin_preferences" ADD CONSTRAINT "system_admin_preferences_system_admin_id_system_admins_id_fk" FOREIGN KEY ("system_admin_id") REFERENCES "public"."system_admins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_actor_at_idx" ON "audit_log" USING btree ("actor_member_id","at");--> statement-breakpoint
CREATE INDEX "audit_log_verb_at_idx" ON "audit_log" USING btree ("verb","at");--> statement-breakpoint
CREATE INDEX "audit_log_record_type_at_idx" ON "audit_log" USING btree ("record_type","at");--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_verb" CHECK ("audit_log"."verb" is null or "audit_log"."verb" in ('added', 'changed', 'deleted', 'removed', 'reset', 'approved', 'downloaded', 'sent'));--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_role" CHECK ("audit_log"."actor_role" is null or "audit_log"."actor_role" in ('admin', 'member', 'system-admin', 'developer', 'hq'));--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_withheld_empty" CHECK (not "audit_log"."withheld" or ("audit_log"."before" is null and "audit_log"."after" is null));