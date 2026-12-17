CREATE TABLE "dues_amounts" (
	"term_id" uuid NOT NULL,
	"account_type_id" uuid NOT NULL,
	"cents" integer NOT NULL,
	CONSTRAINT "dues_amounts_term_id_account_type_id_pk" PRIMARY KEY("term_id","account_type_id"),
	CONSTRAINT "dues_amounts_cents" CHECK ("dues_amounts"."cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "dues_payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"member_id" uuid NOT NULL,
	"cents" integer NOT NULL,
	"paid_on" date NOT NULL,
	"note" text,
	"recorded_by_member_id" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dues_payments_cents" CHECK ("dues_payments"."cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "dues_terms" (
	"term_id" uuid PRIMARY KEY NOT NULL,
	"due_on" date NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fees" (
	"id" uuid PRIMARY KEY NOT NULL,
	"term_id" uuid NOT NULL,
	"name" text NOT NULL,
	"due_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_fees" (
	"fee_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"cents" integer NOT NULL,
	CONSTRAINT "member_fees_fee_id_member_id_pk" PRIMARY KEY("fee_id","member_id"),
	CONSTRAINT "member_fees_cents" CHECK ("member_fees"."cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "dues_amounts" ADD CONSTRAINT "dues_amounts_term_id_dues_terms_term_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."dues_terms"("term_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dues_amounts" ADD CONSTRAINT "dues_amounts_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD CONSTRAINT "dues_payments_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD CONSTRAINT "dues_payments_recorded_by_member_id_members_id_fk" FOREIGN KEY ("recorded_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dues_terms" ADD CONSTRAINT "dues_terms_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fees" ADD CONSTRAINT "fees_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_fees" ADD CONSTRAINT "member_fees_fee_id_fees_id_fk" FOREIGN KEY ("fee_id") REFERENCES "public"."fees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_fees" ADD CONSTRAINT "member_fees_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dues_payments_member_idx" ON "dues_payments" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "fees_term_idx" ON "fees" USING btree ("term_id");--> statement-breakpoint
CREATE INDEX "member_fees_member_idx" ON "member_fees" USING btree ("member_id");