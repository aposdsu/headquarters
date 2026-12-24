CREATE TABLE "ended_position_holdings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"held_from" date,
	"ended_on" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pnm_class_corrections" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"term_id" uuid
);
--> statement-breakpoint
ALTER TABLE "position_holders" ADD COLUMN "held_from" date;--> statement-breakpoint
ALTER TABLE "ended_position_holdings" ADD CONSTRAINT "ended_position_holdings_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ended_position_holdings" ADD CONSTRAINT "ended_position_holdings_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ended_position_holdings" ADD CONSTRAINT "ended_position_holdings_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pnm_class_corrections" ADD CONSTRAINT "pnm_class_corrections_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pnm_class_corrections" ADD CONSTRAINT "pnm_class_corrections_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ended_position_holdings_member_idx" ON "ended_position_holdings" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "ended_position_holdings_position_idx" ON "ended_position_holdings" USING btree ("position_id","term_id");--> statement-breakpoint
-- Anyone already named for a term that hasn't begun is given it from today.
UPDATE "position_holders" h SET "held_from" = current_date FROM "terms" t WHERE t."id" = h."term_id" AND t."starts_on" > current_date;
