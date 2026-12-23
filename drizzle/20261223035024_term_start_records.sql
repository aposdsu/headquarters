ALTER TABLE "term_start_choices" ADD COLUMN "started_ticked" boolean;--> statement-breakpoint
ALTER TABLE "term_starts" ADD COLUMN "statuses_at_start" jsonb;