CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"outbox_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"kind" text NOT NULL,
	"recipients" integer DEFAULT 0 NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"will_retry" boolean DEFAULT false NOT NULL,
	CONSTRAINT "email_log_outbox_id_unique" UNIQUE("outbox_id")
);
--> statement-breakpoint
CREATE TABLE "error_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message" text NOT NULL,
	"location" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"times" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"app_version" text,
	"page" text,
	CONSTRAINT "error_log_same_error" UNIQUE("message","location")
);
--> statement-breakpoint
CREATE TABLE "job_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"outbox_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"job" text NOT NULL,
	"tries" integer DEFAULT 1 NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"will_retry" boolean DEFAULT false NOT NULL,
	CONSTRAINT "job_log_outbox_id_unique" UNIQUE("outbox_id")
);
--> statement-breakpoint
CREATE TABLE "system_sign_in_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"system_admin_id" text,
	"action" text NOT NULL,
	"device" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "system_sign_in_log" ADD CONSTRAINT "system_sign_in_log_system_admin_id_system_admins_id_fk" FOREIGN KEY ("system_admin_id") REFERENCES "public"."system_admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_log_at_idx" ON "email_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "error_log_last_seen_idx" ON "error_log" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "job_log_at_idx" ON "job_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "system_sign_in_log_at_idx" ON "system_sign_in_log" USING btree ("at");