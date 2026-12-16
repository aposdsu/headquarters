ALTER TABLE "account_types" ADD COLUMN "graduation_place" integer;--> statement-breakpoint
ALTER TABLE "account_types" ADD COLUMN "graduates_to" boolean DEFAULT false NOT NULL;