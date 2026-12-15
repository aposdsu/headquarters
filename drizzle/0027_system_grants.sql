CREATE TABLE "system_grants" (
	"member_id" uuid NOT NULL,
	"permission" text NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_grants_member_id_permission_pk" PRIMARY KEY("member_id","permission")
);
--> statement-breakpoint
ALTER TABLE "system_grants" ADD CONSTRAINT "system_grants_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;