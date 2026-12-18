CREATE TABLE "position_transition_steps" (
	"transition_id" uuid NOT NULL,
	"step" text NOT NULL,
	"done_by_member_id" uuid,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_transition_steps_transition_id_step_pk" PRIMARY KEY("transition_id","step"),
	CONSTRAINT "position_transition_steps_step" CHECK ("position_transition_steps"."step" in ('backup-phone', 'backup-email', 'two-step', 'password', 'outgoing', 'incoming'))
);
--> statement-breakpoint
ALTER TABLE "position_transition_steps" ADD CONSTRAINT "position_transition_steps_transition_id_position_transitions_id_fk" FOREIGN KEY ("transition_id") REFERENCES "public"."position_transitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_transition_steps" ADD CONSTRAINT "position_transition_steps_done_by_member_id_members_id_fk" FOREIGN KEY ("done_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;