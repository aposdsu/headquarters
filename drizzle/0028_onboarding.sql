ALTER TABLE "members" ADD COLUMN "middle_name" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "onboarding_step" smallint;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_onboarding_step" CHECK ("members"."onboarding_step" between 1 and 3);