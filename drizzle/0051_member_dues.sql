CREATE TABLE "member_dues" (
	"member_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"cents" integer NOT NULL,
	"note" text NOT NULL,
	"changed_by_member_id" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_dues_member_id_term_id_pk" PRIMARY KEY("member_id","term_id"),
	CONSTRAINT "member_dues_cents" CHECK ("member_dues"."cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "member_dues" ADD CONSTRAINT "member_dues_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_dues" ADD CONSTRAINT "member_dues_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_dues" ADD CONSTRAINT "member_dues_changed_by_member_id_members_id_fk" FOREIGN KEY ("changed_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;