CREATE TABLE "group_leaders" (
	"group_id" uuid NOT NULL,
	"from_day" date NOT NULL,
	"position_id" uuid,
	CONSTRAINT "group_leaders_group_id_from_day_pk" PRIMARY KEY("group_id","from_day")
);
--> statement-breakpoint
ALTER TABLE "group_leaders" ADD CONSTRAINT "group_leaders_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_leaders" ADD CONSTRAINT "group_leaders_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_leaders_position_idx" ON "group_leaders" USING btree ("position_id");