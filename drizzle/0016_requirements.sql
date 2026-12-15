CREATE TABLE "credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requirement_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"part_id" uuid,
	"amount" integer NOT NULL,
	"added_by_member_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credits_amount" CHECK ("credits"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "requirement_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requirement_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "requirement_terms" (
	"requirement_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	CONSTRAINT "requirement_terms_requirement_id_term_id_pk" PRIMARY KEY("requirement_id","term_id")
);
--> statement-breakpoint
CREATE TABLE "requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"kind" text NOT NULL,
	"hand_credit_blocked" boolean DEFAULT false NOT NULL,
	"outside_cap" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requirements_kind" CHECK ("requirements"."kind" in ('hours', 'count', 'percentage', 'counter')),
	CONSTRAINT "requirements_color" CHECK ("requirements"."color" in ('blue', 'green', 'purple', 'orange', 'pink', 'yellow', 'red', 'gray')),
	CONSTRAINT "requirements_cap" CHECK ("requirements"."outside_cap" is null or ("requirements"."outside_cap" >= 0 and "requirements"."kind" <> 'percentage'))
);
--> statement-breakpoint
ALTER TABLE "credits" ADD CONSTRAINT "credits_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credits" ADD CONSTRAINT "credits_part_id_requirement_parts_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."requirement_parts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credits" ADD CONSTRAINT "credits_added_by_member_id_members_id_fk" FOREIGN KEY ("added_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credits" ADD CONSTRAINT "credits_requirement_id_term_id_requirement_terms_requirement_id_term_id_fk" FOREIGN KEY ("requirement_id","term_id") REFERENCES "public"."requirement_terms"("requirement_id","term_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirement_parts" ADD CONSTRAINT "requirement_parts_requirement_id_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirement_terms" ADD CONSTRAINT "requirement_terms_requirement_id_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requirement_terms" ADD CONSTRAINT "requirement_terms_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credits_requirement_term_idx" ON "credits" USING btree ("requirement_id","term_id");--> statement-breakpoint
CREATE INDEX "credits_member_idx" ON "credits" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "requirement_parts_requirement_idx" ON "requirement_parts" USING btree ("requirement_id");--> statement-breakpoint
CREATE INDEX "requirement_terms_term_idx" ON "requirement_terms" USING btree ("term_id");