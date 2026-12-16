CREATE TABLE "requirement_overrides" (
	"requirement_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"set_by_member_id" uuid,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requirement_overrides_requirement_id_term_id_member_id_pk" PRIMARY KEY("requirement_id","term_id","member_id"),
	CONSTRAINT "requirement_overrides_amount" CHECK ("requirement_overrides"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "requirement_targets" (
	"requirement_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"account_type_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	CONSTRAINT "requirement_targets_requirement_id_term_id_account_type_id_pk" PRIMARY KEY("requirement_id","term_id","account_type_id"),
	CONSTRAINT "requirement_targets_amount" CHECK ("requirement_targets"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "requirement_overrides" ADD CONSTRAINT "requirement_overrides_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirement_overrides" ADD CONSTRAINT "requirement_overrides_set_by_member_id_members_id_fk" FOREIGN KEY ("set_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirement_overrides" ADD CONSTRAINT "requirement_overrides_requirement_term_fk" FOREIGN KEY ("requirement_id","term_id") REFERENCES "public"."requirement_terms"("requirement_id","term_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirement_targets" ADD CONSTRAINT "requirement_targets_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirement_targets" ADD CONSTRAINT "requirement_targets_requirement_term_fk" FOREIGN KEY ("requirement_id","term_id") REFERENCES "public"."requirement_terms"("requirement_id","term_id") ON DELETE cascade ON UPDATE no action;