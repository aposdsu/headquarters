CREATE TABLE "stored_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"bucket" text NOT NULL,
	"kind" text NOT NULL,
	"size" integer NOT NULL,
	"content_type" text NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"belongs_to_type" text NOT NULL,
	"belongs_to_id" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"delete_reason" text,
	CONSTRAINT "stored_files_key_unique" UNIQUE("key"),
	CONSTRAINT "stored_files_size_positive" CHECK ("stored_files"."size" > 0),
	CONSTRAINT "stored_files_deleted_with_reason" CHECK (("stored_files"."deleted_at" is null) = ("stored_files"."delete_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "unrecorded_files" (
	"key" text PRIMARY KEY NOT NULL,
	"bucket" text NOT NULL,
	"found_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_uploaded_by_members_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_deleted_by_members_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stored_files_belongs_to_idx" ON "stored_files" USING btree ("belongs_to_type","belongs_to_id");--> statement-breakpoint
CREATE INDEX "stored_files_unconfirmed_idx" ON "stored_files" USING btree ("created_at") WHERE "stored_files"."confirmed_at" is null and "stored_files"."deleted_at" is null;