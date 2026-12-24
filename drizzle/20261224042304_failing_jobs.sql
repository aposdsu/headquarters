ALTER TABLE "outbox" ADD COLUMN "failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "waiting" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The closest there is to how often work still waiting has failed so far.
UPDATE "outbox" SET "failures" = "attempts" WHERE "done_at" IS NULL AND "attempts" > 0;
