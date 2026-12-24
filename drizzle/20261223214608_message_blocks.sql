CREATE TABLE "message_blocks" (
	"blocker_member_id" uuid NOT NULL,
	"blocked_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_blocks_blocker_member_id_blocked_member_id_pk" PRIMARY KEY("blocker_member_id","blocked_member_id"),
	CONSTRAINT "message_blocks_someone_else" CHECK ("message_blocks"."blocker_member_id" <> "message_blocks"."blocked_member_id")
);
--> statement-breakpoint
ALTER TABLE "message_blocks" ADD CONSTRAINT "message_blocks_blocker_member_id_members_id_fk" FOREIGN KEY ("blocker_member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_blocks" ADD CONSTRAINT "message_blocks_blocked_member_id_members_id_fk" FOREIGN KEY ("blocked_member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_blocks_blocked_idx" ON "message_blocks" USING btree ("blocked_member_id");