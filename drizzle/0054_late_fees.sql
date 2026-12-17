CREATE TABLE "late_fee_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"cents" integer NOT NULL,
	"grace_days" integer NOT NULL,
	"first_due_on" date,
	CONSTRAINT "late_fee_settings_one_row" CHECK ("late_fee_settings"."id"),
	CONSTRAINT "late_fee_settings_cents" CHECK ("late_fee_settings"."cents" > 0),
	CONSTRAINT "late_fee_settings_grace" CHECK ("late_fee_settings"."grace_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "late_fees" (
	"member_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"cents" integer NOT NULL,
	"due_on" date NOT NULL,
	"unpaid_by" date NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "late_fees_member_id_term_id_pk" PRIMARY KEY("member_id","term_id"),
	CONSTRAINT "late_fees_cents" CHECK ("late_fees"."cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "late_fees" ADD CONSTRAINT "late_fees_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_fees" ADD CONSTRAINT "late_fees_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;