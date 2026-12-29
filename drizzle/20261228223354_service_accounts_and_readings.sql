CREATE TABLE "service_accounts" (
	"service" text PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"others" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_readings" (
	"service" text PRIMARY KEY NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"reading" jsonb NOT NULL
);
