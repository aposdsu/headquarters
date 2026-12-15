ALTER TABLE "members" ADD COLUMN "preferred_first_name" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "pronouns" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "birthday_month" smallint;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "birthday_day" smallint;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_birthday" CHECK (("members"."birthday_month" is null and "members"."birthday_day" is null) or ("members"."birthday_month" between 1 and 12 and "members"."birthday_day" between 1 and 31 and make_date(2000, "members"."birthday_month", "members"."birthday_day") is not null));