CREATE TABLE "member_account_type_changes" (
	"member_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"changed_on" date NOT NULL,
	CONSTRAINT "member_account_type_changes_member_id_term_id_pk" PRIMARY KEY("member_id","term_id")
);
--> statement-breakpoint
ALTER TABLE "member_account_type_changes" ADD CONSTRAINT "member_account_type_changes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_account_type_changes" ADD CONSTRAINT "member_account_type_changes_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_account_types" DROP COLUMN "changed_on";