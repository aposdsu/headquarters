ALTER TABLE "audit_log" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "request_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_log_request_unique" ON "audit_log" USING btree ("action","request_id");