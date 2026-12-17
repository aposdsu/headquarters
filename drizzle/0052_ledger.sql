CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"direction" text NOT NULL,
	"cents" integer NOT NULL,
	"entered_on" date NOT NULL,
	"category" text NOT NULL,
	"note" text NOT NULL,
	"recorded_by_member_id" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_cents" CHECK ("ledger_entries"."cents" > 0),
	CONSTRAINT "ledger_entries_direction" CHECK ("ledger_entries"."direction" in ('in', 'out'))
);
--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_recorded_by_member_id_members_id_fk" FOREIGN KEY ("recorded_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_entries_entered_on_idx" ON "ledger_entries" USING btree ("entered_on");