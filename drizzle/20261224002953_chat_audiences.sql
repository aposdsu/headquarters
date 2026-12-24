CREATE TABLE "chat_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"account_type_id" uuid,
	"group_id" uuid,
	"position_id" uuid,
	CONSTRAINT "chat_audiences_one" CHECK (num_nonnulls("chat_audiences"."account_type_id", "chat_audiences"."group_id", "chat_audiences"."position_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "waiting" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_audiences" ADD CONSTRAINT "chat_audiences_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_audiences" ADD CONSTRAINT "chat_audiences_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_audiences" ADD CONSTRAINT "chat_audiences_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_audiences" ADD CONSTRAINT "chat_audiences_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_audiences_chat_idx" ON "chat_audiences" USING btree ("chat_id");