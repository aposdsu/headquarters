CREATE TABLE "announcement_dismissals" (
	"announcement_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"banner_closed_at" timestamp with time zone,
	"popup_seen_at" timestamp with time zone,
	CONSTRAINT "announcement_dismissals_announcement_id_member_id_pk" PRIMARY KEY("announcement_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "budget_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"budget_id" uuid NOT NULL,
	"group_id" uuid,
	"member_id" uuid,
	CONSTRAINT "budget_audiences_one" CHECK (num_nonnulls("budget_audiences"."group_id", "budget_audiences"."member_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"term_id" uuid NOT NULL,
	"group_id" uuid,
	"position_id" uuid,
	"name" text NOT NULL,
	"cents" integer NOT NULL,
	"holders_can_see" boolean DEFAULT true NOT NULL,
	"exec_board_can_see" boolean DEFAULT false NOT NULL,
	"created_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budgets_group_once" UNIQUE("term_id","group_id"),
	CONSTRAINT "budgets_position_once" UNIQUE("term_id","position_id"),
	CONSTRAINT "budgets_one_holder" CHECK (num_nonnulls("budgets"."group_id", "budgets"."position_id") = 1),
	CONSTRAINT "budgets_cents" CHECK ("budgets"."cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "calendar_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"calendar_id" uuid NOT NULL,
	"account_type_id" uuid,
	"group_id" uuid,
	"position_id" uuid,
	"member_id" uuid,
	CONSTRAINT "calendar_audiences_one" CHECK (num_nonnulls("calendar_audiences"."account_type_id", "calendar_audiences"."group_id", "calendar_audiences"."position_id", "calendar_audiences"."member_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "calendar_editors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"calendar_id" uuid NOT NULL,
	"role_id" uuid,
	"group_id" uuid,
	"position_id" uuid,
	"member_id" uuid,
	CONSTRAINT "calendar_editors_one" CHECK (num_nonnulls("calendar_editors"."role_id", "calendar_editors"."group_id", "calendar_editors"."position_id", "calendar_editors"."member_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "event_attendance_decisions" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"amounts" jsonb,
	"drove" boolean DEFAULT false NOT NULL,
	"decided_by_member_id" uuid,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_attendance_decisions_event_id_member_id_pk" PRIMARY KEY("event_id","member_id"),
	CONSTRAINT "event_attendance_decisions_decision" CHECK ("event_attendance_decisions"."decision" in ('approved', 'rejected', 'excused'))
);
--> statement-breakpoint
CREATE TABLE "event_car_riders" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"driver_id" uuid,
	"dropped_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_car_riders_event_id_member_id_pk" PRIMARY KEY("event_id","member_id"),
	CONSTRAINT "event_car_riders_seat_or_dropped" CHECK (("event_car_riders"."driver_id" is null) <> ("event_car_riders"."dropped_by_id" is null))
);
--> statement-breakpoint
CREATE TABLE "event_cars" (
	"event_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"seats" smallint NOT NULL,
	"leaving_from" text,
	"leaving_at" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_cars_event_id_driver_id_pk" PRIMARY KEY("event_id","driver_id"),
	CONSTRAINT "event_cars_seats" CHECK ("event_cars"."seats" between 1 and 20),
	CONSTRAINT "event_cars_leaving_at" CHECK ("event_cars"."leaving_at" is null or "event_cars"."leaving_at" between 0 and 1439)
);
--> statement-breakpoint
CREATE TABLE "event_chair_credits" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"requirement_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	CONSTRAINT "event_chair_credits_event_id_member_id_requirement_id_pk" PRIMARY KEY("event_id","member_id","requirement_id"),
	CONSTRAINT "event_chair_credits_amount" CHECK ("event_chair_credits"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "event_guests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"answer" text DEFAULT 'needs-action' NOT NULL,
	"answer_read_at" timestamp with time zone,
	"added_by_member_id" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_guests_answer" CHECK ("event_guests"."answer" in ('needs-action', 'yes', 'no', 'maybe'))
);
--> statement-breakpoint
CREATE TABLE "event_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text,
	"created_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_minutes" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"drive_file_id" text NOT NULL,
	"resource_key" text,
	"url" text NOT NULL,
	"name" text NOT NULL,
	"file_modified_at" timestamp with time zone,
	"linked_by_member_id" uuid,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unavailable_at" timestamp with time zone,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "event_waitlist" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ask_first" boolean DEFAULT false NOT NULL,
	"offered_at" timestamp with time zone,
	"hold_until" timestamp with time zone,
	CONSTRAINT "event_waitlist_event_id_member_id_pk" PRIMARY KEY("event_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "group_email_audiences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_email_id" uuid NOT NULL,
	"account_type_id" uuid,
	"group_id" uuid,
	"position_id" uuid,
	"member_id" uuid,
	CONSTRAINT "group_email_audiences_one" CHECK (num_nonnulls("group_email_audiences"."account_type_id", "group_email_audiences"."group_id", "group_email_audiences"."position_id", "group_email_audiences"."member_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "group_emails" (
	"id" uuid PRIMARY KEY NOT NULL,
	"sent_by_member_id" uuid,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"saved_filter_id" uuid,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recipient_count" integer NOT NULL,
	"skipped_bounced" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_preferences" (
	"member_id" uuid NOT NULL,
	"name" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_preferences_member_id_name_pk" PRIMARY KEY("member_id","name")
);
--> statement-breakpoint
CREATE TABLE "position_transitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position_id" uuid NOT NULL,
	"from_term_id" uuid NOT NULL,
	"to_term_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by_member_id" uuid,
	CONSTRAINT "position_transitions_task_id_unique" UNIQUE("task_id"),
	CONSTRAINT "position_transitions_once" UNIQUE("position_id","to_term_id")
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "saved_filters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"name" text NOT NULL,
	"filter" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"name" text NOT NULL,
	"subject" text NOT NULL,
	"term" text DEFAULT 'current' NOT NULL,
	"columns" jsonb NOT NULL,
	"filters" jsonb NOT NULL,
	"view" text DEFAULT 'table' NOT NULL,
	"chart" jsonb,
	"shared" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_reports_subject" CHECK ("saved_reports"."subject" in ('members', 'credit', 'events', 'attendance', 'money')),
	CONSTRAINT "saved_reports_view" CHECK ("saved_reports"."view" in ('table', 'bar', 'line'))
);
--> statement-breakpoint
CREATE TABLE "shared_file_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"starred_for_everyone_by_member_id" uuid,
	"starred_for_everyone_at" timestamp with time zone,
	"created_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_file_folders_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "shared_file_stars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"file_id" uuid,
	"folder_id" uuid,
	CONSTRAINT "shared_file_stars_one" CHECK (num_nonnulls("shared_file_stars"."file_id", "shared_file_stars"."folder_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "store_item_sizes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"size" text NOT NULL,
	"price_cents" integer NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "store_item_sizes_item_size" UNIQUE("item_id","size"),
	CONSTRAINT "store_item_sizes_price" CHECK ("store_item_sizes"."price_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "store_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"photo_file_id" uuid,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "store_orders_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1001 CACHE 1),
	"member_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"item_name" text NOT NULL,
	"size" text NOT NULL,
	"quantity" smallint NOT NULL,
	"total_cents" integer NOT NULL,
	"status" text DEFAULT 'not-paid' NOT NULL,
	"ordered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	"picked_up_at" timestamp with time zone,
	CONSTRAINT "store_orders_number_unique" UNIQUE("number"),
	CONSTRAINT "store_orders_quantity" CHECK ("store_orders"."quantity" > 0),
	CONSTRAINT "store_orders_total" CHECK ("store_orders"."total_cents" > 0),
	CONSTRAINT "store_orders_status" CHECK ("store_orders"."status" in ('not-paid', 'paid', 'picked-up'))
);
--> statement-breakpoint
CREATE TABLE "subscribed_calendar_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"calendar_id" uuid NOT NULL,
	"google_event_id" text NOT NULL,
	"title" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"location" text,
	"description" text,
	"html_link" text,
	CONSTRAINT "subscribed_calendar_events_once" UNIQUE("calendar_id","google_event_id")
);
--> statement-breakpoint
CREATE TABLE "task_form_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"title" text,
	"next_section_id" uuid
);
--> statement-breakpoint
CREATE TABLE "task_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"section_id" uuid,
	"position" smallint NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"options" jsonb,
	CONSTRAINT "task_questions_kind" CHECK ("task_questions"."kind" in ('short', 'paragraph', 'choice', 'checkboxes', 'dropdown', 'date', 'file'))
);
--> statement-breakpoint
CREATE TABLE "task_submissions" (
	"task_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"state" text DEFAULT 'submitted' NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by_member_id" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "task_submissions_task_id_member_id_pk" PRIMARY KEY("task_id","member_id"),
	CONSTRAINT "task_submissions_state" CHECK ("task_submissions"."state" in ('submitted', 'approved', 'sent-back'))
);
--> statement-breakpoint
ALTER TABLE "dues_amounts" DROP CONSTRAINT "dues_amounts_cents";--> statement-breakpoint
ALTER TABLE "event_check_ins" DROP CONSTRAINT "event_check_ins_method";--> statement-breakpoint
ALTER TABLE "google_connections" DROP CONSTRAINT "google_connections_account";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_how";--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "banner_text" text;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "banner_tone" text;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "banner_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "banner_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "popup_title" text;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "popup_text" text;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "popup_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN "popup_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calendars" ADD COLUMN "subscribed_google_id" text;--> statement-breakpoint
ALTER TABLE "calendars" ADD COLUMN "google_name" text;--> statement-breakpoint
ALTER TABLE "calendars" ADD COLUMN "sync_token" text;--> statement-breakpoint
ALTER TABLE "calendars" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calendars" ADD COLUMN "read_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credits" ADD COLUMN "source" text DEFAULT 'hand' NOT NULL;--> statement-breakpoint
ALTER TABLE "credits" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD COLUMN "dues_term_id" uuid;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD COLUMN "fee_id" uuid;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD COLUMN "late_fee_term_id" uuid;--> statement-breakpoint
ALTER TABLE "event_check_ins" ADD COLUMN "photo_file_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "reminder" text DEFAULT 'evening-before' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "closed_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "close_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "close_approved_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "offers_typed_code" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "link_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "guest_answers_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "budget_id" uuid;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "thumbnail_file_id" uuid;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "unavailable_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "uploaded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "folder_id" uuid;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "starred_for_everyone_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "shared_files" ADD COLUMN "starred_for_everyone_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "dues_term_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "delete_uploads" text DEFAULT 'after-approval' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "approver_member_id" uuid;--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_dismissals" ADD CONSTRAINT "announcement_dismissals_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_audiences" ADD CONSTRAINT "budget_audiences_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_audiences" ADD CONSTRAINT "budget_audiences_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_audiences" ADD CONSTRAINT "budget_audiences_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_created_by_member_id_members_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_audiences" ADD CONSTRAINT "calendar_audiences_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_audiences" ADD CONSTRAINT "calendar_audiences_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_audiences" ADD CONSTRAINT "calendar_audiences_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_audiences" ADD CONSTRAINT "calendar_audiences_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_audiences" ADD CONSTRAINT "calendar_audiences_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_editors" ADD CONSTRAINT "calendar_editors_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_editors" ADD CONSTRAINT "calendar_editors_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_editors" ADD CONSTRAINT "calendar_editors_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_editors" ADD CONSTRAINT "calendar_editors_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_editors" ADD CONSTRAINT "calendar_editors_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_attendance_decisions" ADD CONSTRAINT "event_attendance_decisions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_attendance_decisions" ADD CONSTRAINT "event_attendance_decisions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_attendance_decisions" ADD CONSTRAINT "event_attendance_decisions_decided_by_member_id_members_id_fk" FOREIGN KEY ("decided_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_dropped_by_id_members_id_fk" FOREIGN KEY ("dropped_by_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_event_id_driver_id_event_cars_event_id_driver_id_fk" FOREIGN KEY ("event_id","driver_id") REFERENCES "public"."event_cars"("event_id","driver_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_cars" ADD CONSTRAINT "event_cars_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_cars" ADD CONSTRAINT "event_cars_driver_id_members_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_chair_credits" ADD CONSTRAINT "event_chair_credits_requirement_id_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_chair_credits" ADD CONSTRAINT "event_chair_credits_chair_fk" FOREIGN KEY ("event_id","member_id") REFERENCES "public"."event_chairs"("event_id","member_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_guests" ADD CONSTRAINT "event_guests_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_guests" ADD CONSTRAINT "event_guests_added_by_member_id_members_id_fk" FOREIGN KEY ("added_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_created_by_member_id_members_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_minutes" ADD CONSTRAINT "event_minutes_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_minutes" ADD CONSTRAINT "event_minutes_linked_by_member_id_members_id_fk" FOREIGN KEY ("linked_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_waitlist" ADD CONSTRAINT "event_waitlist_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_waitlist" ADD CONSTRAINT "event_waitlist_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_email_audiences" ADD CONSTRAINT "group_email_audiences_group_email_id_group_emails_id_fk" FOREIGN KEY ("group_email_id") REFERENCES "public"."group_emails"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_email_audiences" ADD CONSTRAINT "group_email_audiences_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_email_audiences" ADD CONSTRAINT "group_email_audiences_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_email_audiences" ADD CONSTRAINT "group_email_audiences_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_email_audiences" ADD CONSTRAINT "group_email_audiences_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_emails" ADD CONSTRAINT "group_emails_sent_by_member_id_members_id_fk" FOREIGN KEY ("sent_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_emails" ADD CONSTRAINT "group_emails_saved_filter_id_saved_filters_id_fk" FOREIGN KEY ("saved_filter_id") REFERENCES "public"."saved_filters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_preferences" ADD CONSTRAINT "member_preferences_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_transitions" ADD CONSTRAINT "position_transitions_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_transitions" ADD CONSTRAINT "position_transitions_from_term_id_terms_id_fk" FOREIGN KEY ("from_term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_transitions" ADD CONSTRAINT "position_transitions_to_term_id_terms_id_fk" FOREIGN KEY ("to_term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_transitions" ADD CONSTRAINT "position_transitions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_transitions" ADD CONSTRAINT "position_transitions_completed_by_member_id_members_id_fk" FOREIGN KEY ("completed_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_filters" ADD CONSTRAINT "saved_filters_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_file_folders" ADD CONSTRAINT "shared_file_folders_parent_id_shared_file_folders_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."shared_file_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_file_folders" ADD CONSTRAINT "shared_file_folders_starred_for_everyone_by_member_id_members_id_fk" FOREIGN KEY ("starred_for_everyone_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_file_folders" ADD CONSTRAINT "shared_file_folders_created_by_member_id_members_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_file_stars" ADD CONSTRAINT "shared_file_stars_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_file_stars" ADD CONSTRAINT "shared_file_stars_file_id_shared_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."shared_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_file_stars" ADD CONSTRAINT "shared_file_stars_folder_id_shared_file_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."shared_file_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_item_sizes" ADD CONSTRAINT "store_item_sizes_item_id_store_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."store_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_items" ADD CONSTRAINT "store_items_photo_file_id_stored_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."stored_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_item_id_store_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."store_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscribed_calendar_events" ADD CONSTRAINT "subscribed_calendar_events_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_form_sections" ADD CONSTRAINT "task_form_sections_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_form_sections" ADD CONSTRAINT "task_form_sections_next_section_id_task_form_sections_id_fk" FOREIGN KEY ("next_section_id") REFERENCES "public"."task_form_sections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_questions" ADD CONSTRAINT "task_questions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_questions" ADD CONSTRAINT "task_questions_section_id_task_form_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."task_form_sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_submissions" ADD CONSTRAINT "task_submissions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_submissions" ADD CONSTRAINT "task_submissions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_submissions" ADD CONSTRAINT "task_submissions_decided_by_member_id_members_id_fk" FOREIGN KEY ("decided_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_audiences_budget_idx" ON "budget_audiences" USING btree ("budget_id");--> statement-breakpoint
CREATE INDEX "calendar_audiences_calendar_idx" ON "calendar_audiences" USING btree ("calendar_id");--> statement-breakpoint
CREATE INDEX "calendar_editors_calendar_idx" ON "calendar_editors" USING btree ("calendar_id");--> statement-breakpoint
CREATE INDEX "event_attendance_decisions_member_idx" ON "event_attendance_decisions" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "event_chair_credits_requirement_idx" ON "event_chair_credits" USING btree ("requirement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_guests_email_once" ON "event_guests" USING btree ("event_id",lower("email")) WHERE "event_guests"."email" is not null;--> statement-breakpoint
CREATE INDEX "event_guests_event_idx" ON "event_guests" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_waitlist_order_idx" ON "event_waitlist" USING btree ("event_id","joined_at");--> statement-breakpoint
CREATE INDEX "group_email_audiences_email_idx" ON "group_email_audiences" USING btree ("group_email_id");--> statement-breakpoint
CREATE INDEX "push_subscriptions_member_idx" ON "push_subscriptions" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_filters_name_once" ON "saved_filters" USING btree ("member_id",lower("name"));--> statement-breakpoint
CREATE INDEX "saved_reports_member_idx" ON "saved_reports" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shared_file_folders_name_in_place" ON "shared_file_folders" USING btree (coalesce("parent_id", '00000000-0000-0000-0000-000000000000'),lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "shared_file_stars_file_once" ON "shared_file_stars" USING btree ("member_id","file_id") WHERE "shared_file_stars"."file_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "shared_file_stars_folder_once" ON "shared_file_stars" USING btree ("member_id","folder_id") WHERE "shared_file_stars"."folder_id" is not null;--> statement-breakpoint
CREATE INDEX "store_orders_member_idx" ON "store_orders" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "store_orders_item_idx" ON "store_orders" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "subscribed_calendar_events_calendar_idx" ON "subscribed_calendar_events" USING btree ("calendar_id","starts_at");--> statement-breakpoint
CREATE INDEX "task_form_sections_task_idx" ON "task_form_sections" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_questions_task_idx" ON "task_questions" USING btree ("task_id");--> statement-breakpoint
ALTER TABLE "credits" ADD CONSTRAINT "credits_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD CONSTRAINT "dues_payments_dues_term_id_dues_terms_term_id_fk" FOREIGN KEY ("dues_term_id") REFERENCES "public"."dues_terms"("term_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD CONSTRAINT "dues_payments_fee_fk" FOREIGN KEY ("fee_id","member_id") REFERENCES "public"."member_fees"("fee_id","member_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dues_payments" ADD CONSTRAINT "dues_payments_late_fee_fk" FOREIGN KEY ("member_id","late_fee_term_id") REFERENCES "public"."late_fees"("member_id","term_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_check_ins" ADD CONSTRAINT "event_check_ins_photo_file_id_stored_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_closed_by_member_id_members_id_fk" FOREIGN KEY ("closed_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_close_approved_by_member_id_members_id_fk" FOREIGN KEY ("close_approved_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_link_id_event_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."event_links"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_files" ADD CONSTRAINT "shared_files_thumbnail_file_id_stored_files_id_fk" FOREIGN KEY ("thumbnail_file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_files" ADD CONSTRAINT "shared_files_folder_id_shared_file_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."shared_file_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_files" ADD CONSTRAINT "shared_files_starred_for_everyone_by_member_id_members_id_fk" FOREIGN KEY ("starred_for_everyone_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_dues_term_id_terms_id_fk" FOREIGN KEY ("dues_term_id") REFERENCES "public"."terms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_approver_member_id_members_id_fk" FOREIGN KEY ("approver_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcements_banner_until_idx" ON "announcements" USING btree ("banner_until") WHERE "announcements"."banner_until" is not null;--> statement-breakpoint
CREATE INDEX "announcements_popup_until_idx" ON "announcements" USING btree ("popup_until") WHERE "announcements"."popup_until" is not null;--> statement-breakpoint
CREATE INDEX "credits_event_idx" ON "credits" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "events_link_idx" ON "events" USING btree ("link_id");--> statement-breakpoint
CREATE INDEX "events_waiting_to_close_idx" ON "events" USING btree ("ends_at") WHERE "events"."closed_at" is null and "events"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX "ledger_entries_budget_idx" ON "ledger_entries" USING btree ("budget_id");--> statement-breakpoint
CREATE INDEX "shared_files_folder_idx" ON "shared_files" USING btree ("folder_id");--> statement-breakpoint
ALTER TABLE "calendars" ADD CONSTRAINT "calendars_subscribed_google_id_unique" UNIQUE("subscribed_google_id");--> statement-breakpoint
ALTER TABLE "shared_files" ADD CONSTRAINT "shared_files_slug_unique" UNIQUE("slug");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_dues_term_id_unique" UNIQUE("dues_term_id");--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_banner_tone" CHECK ("announcements"."banner_tone" in ('urgent', 'warning', 'notice'));--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_banner_text_length" CHECK (char_length("announcements"."banner_text") <= 120);--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_banner_all_or_none" CHECK (num_nulls("announcements"."banner_text", "announcements"."banner_tone", "announcements"."banner_from", "announcements"."banner_until") in (0, 4));--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_popup_all_or_none" CHECK (num_nulls("announcements"."popup_title", "announcements"."popup_text", "announcements"."popup_from", "announcements"."popup_until") in (0, 4));--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_banner_window" CHECK ("announcements"."banner_until" > "announcements"."banner_from");--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_popup_window" CHECK ("announcements"."popup_until" > "announcements"."popup_from");--> statement-breakpoint
ALTER TABLE "calendars" ADD CONSTRAINT "calendars_subscribed_not_requirement" CHECK ("calendars"."subscribed_google_id" is null or "calendars"."requirement_id" is null);--> statement-breakpoint
ALTER TABLE "credits" ADD CONSTRAINT "credits_source" CHECK ("credits"."source" in ('hand', 'event', 'linked'));--> statement-breakpoint
ALTER TABLE "credits" ADD CONSTRAINT "credits_source_event" CHECK (("credits"."source" = 'hand') = ("credits"."event_id" is null));--> statement-breakpoint
ALTER TABLE "dues_amounts" ADD CONSTRAINT "dues_amounts_cents" CHECK ("dues_amounts"."cents" >= 0);--> statement-breakpoint
ALTER TABLE "dues_payments" ADD CONSTRAINT "dues_payments_one_charge" CHECK (num_nonnulls("dues_payments"."dues_term_id", "dues_payments"."fee_id", "dues_payments"."late_fee_term_id") <= 1);--> statement-breakpoint
ALTER TABLE "event_check_ins" ADD CONSTRAINT "event_check_ins_photo" CHECK (("event_check_ins"."method" = 'photo') = ("event_check_ins"."photo_file_id" is not null));--> statement-breakpoint
ALTER TABLE "event_check_ins" ADD CONSTRAINT "event_check_ins_method" CHECK ("event_check_ins"."method" in ('qr', 'hand', 'photo', 'typed'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_reminder" CHECK ("events"."reminder" in ('none', 'evening-before', '24-hours-before', '2-hours-before'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_close_approved_when_closed" CHECK ("events"."close_approved_at" is null or "events"."closed_at" is not null);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_close_approver_has_time" CHECK ("events"."close_approved_by_member_id" is null or "events"."close_approved_at" is not null);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_close_approver_not_closer" CHECK ("events"."close_approved_by_member_id" is null or "events"."close_approved_by_member_id" is distinct from "events"."closed_by_member_id");--> statement-breakpoint
ALTER TABLE "google_connections" ADD CONSTRAINT "google_connections_account" CHECK ("google_connections"."account" in ('sending', 'calendar', 'files'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_delete_uploads" CHECK ("tasks"."delete_uploads" in ('after-approval', 'when-task-closes'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_how" CHECK ("tasks"."how" in ('tick', 'form', 'dues', 'transition'));--> statement-breakpoint
-- Credit counts from a close's approval, so an event closed before closing
-- could need one counts as approved when it was closed.
UPDATE "events" SET "close_approved_at" = "closed_at" WHERE "closed_at" IS NOT NULL;--> statement-breakpoint
-- Editing moves from "Create events" to each calendar's editors. Every role
-- holding Create events becomes an editor of every calendar, so nobody loses
-- access they have now. The starter Chair role is left out: chairs edit only
-- their own events, and only when the chapter allows it. Nothing marks that
-- role but the name an earlier migration gave it.
INSERT INTO "calendar_editors" ("calendar_id", "role_id")
SELECT "calendars"."id", "role_permissions"."role_id"
FROM "calendars" CROSS JOIN "role_permissions"
WHERE "role_permissions"."permission" = 'create-events'
  AND "calendars"."subscribed_google_id" IS NULL
  AND "role_permissions"."role_id" NOT IN (SELECT "id" FROM "roles" WHERE "name" = 'Chair');
