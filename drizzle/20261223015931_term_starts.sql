CREATE TABLE "term_start_choices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"term_id" uuid NOT NULL,
	"position_id" uuid,
	"member_id" uuid,
	"grant_id" uuid,
	"requirement_id" uuid,
	"carry" boolean NOT NULL,
	CONSTRAINT "term_start_choices_once" UNIQUE NULLS NOT DISTINCT("term_id","position_id","member_id","grant_id","requirement_id"),
	CONSTRAINT "term_start_choices_one_target" CHECK (num_nonnulls("term_start_choices"."position_id", "term_start_choices"."grant_id", "term_start_choices"."requirement_id") = 1 and ("term_start_choices"."position_id" is null) = ("term_start_choices"."member_id" is null))
);
--> statement-breakpoint
CREATE TABLE "term_starts" (
	"term_id" uuid PRIMARY KEY NOT NULL,
	"settled_at" timestamp with time zone,
	"left_alone_because" text,
	"from_term_id" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_member_id" uuid,
	"requirements_carried_at" timestamp with time zone,
	"requirements_carried_by_member_id" uuid,
	"carried_at" timestamp with time zone,
	"carried_by_member_id" uuid,
	"carried_because" text
);
--> statement-breakpoint
ALTER TABLE "term_start_choices" ADD CONSTRAINT "term_start_choices_term_id_term_starts_term_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."term_starts"("term_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_start_choices" ADD CONSTRAINT "term_start_choices_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_start_choices" ADD CONSTRAINT "term_start_choices_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_start_choices" ADD CONSTRAINT "term_start_choices_grant_id_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_start_choices" ADD CONSTRAINT "term_start_choices_requirement_id_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_starts" ADD CONSTRAINT "term_starts_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_starts" ADD CONSTRAINT "term_starts_from_term_id_terms_id_fk" FOREIGN KEY ("from_term_id") REFERENCES "public"."terms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_starts" ADD CONSTRAINT "term_starts_reviewed_by_member_id_members_id_fk" FOREIGN KEY ("reviewed_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_starts" ADD CONSTRAINT "term_starts_requirements_carried_by_member_id_members_id_fk" FOREIGN KEY ("requirements_carried_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_starts" ADD CONSTRAINT "term_starts_carried_by_member_id_members_id_fk" FOREIGN KEY ("carried_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;