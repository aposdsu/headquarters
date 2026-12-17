CREATE TABLE "task_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"account_type_id" uuid,
	"group_id" uuid,
	"position_id" uuid,
	"member_id" uuid,
	CONSTRAINT "task_audiences_one" CHECK (num_nonnulls("task_audiences"."account_type_id", "task_audiences"."group_id", "task_audiences"."position_id", "task_audiences"."member_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "task_completions" (
	"task_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_completions_task_id_member_id_pk" PRIMARY KEY("task_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"term_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"how" text DEFAULT 'tick' NOT NULL,
	"created_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_how" CHECK ("tasks"."how" in ('tick'))
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "progress_sort" text;--> statement-breakpoint
ALTER TABLE "task_audiences" ADD CONSTRAINT "task_audiences_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_audiences" ADD CONSTRAINT "task_audiences_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_audiences" ADD CONSTRAINT "task_audiences_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_audiences" ADD CONSTRAINT "task_audiences_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_audiences" ADD CONSTRAINT "task_audiences_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_member_id_members_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_audiences_task_idx" ON "task_audiences" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_completions_member_idx" ON "task_completions" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "tasks_term_idx" ON "tasks" USING btree ("term_id");--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_progress_sort" CHECK ("members"."progress_sort" is null or "members"."progress_sort" in ('behind', 'needed', 'name'));