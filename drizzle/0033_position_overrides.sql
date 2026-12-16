CREATE TABLE "position_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position_id" uuid NOT NULL,
	"permission" text NOT NULL,
	"effect" text NOT NULL,
	"set_by_member_id" uuid,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_overrides_once" UNIQUE("position_id","permission"),
	CONSTRAINT "position_overrides_effect" CHECK ("position_overrides"."effect" in ('add', 'take-away'))
);
--> statement-breakpoint
ALTER TABLE "position_overrides" ADD CONSTRAINT "position_overrides_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_overrides" ADD CONSTRAINT "position_overrides_set_by_member_id_members_id_fk" FOREIGN KEY ("set_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;