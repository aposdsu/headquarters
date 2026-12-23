ALTER TABLE "term_start_choices" ADD COLUMN "started_ticked" boolean;--> statement-breakpoint
ALTER TABLE "term_starts" ADD COLUMN "reviewed_from_term_id" uuid;--> statement-breakpoint
ALTER TABLE "term_starts" ADD COLUMN "statuses_at_start" jsonb;--> statement-breakpoint
ALTER TABLE "term_starts" ADD CONSTRAINT "term_starts_reviewed_from_term_id_terms_id_fk" FOREIGN KEY ("reviewed_from_term_id") REFERENCES "public"."terms"("id") ON DELETE set null ON UPDATE no action;