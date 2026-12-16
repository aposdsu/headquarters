CREATE TABLE "families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "family_links" (
	"big_id" uuid NOT NULL,
	"little_id" uuid NOT NULL,
	"official" boolean DEFAULT true NOT NULL,
	"seq" integer GENERATED ALWAYS AS IDENTITY (sequence name "family_links_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	CONSTRAINT "family_links_big_id_little_id_pk" PRIMARY KEY("big_id","little_id"),
	CONSTRAINT "family_links_not_self" CHECK ("family_links"."big_id" <> "family_links"."little_id")
);
--> statement-breakpoint
CREATE TABLE "line_families" (
	"root_id" uuid PRIMARY KEY NOT NULL,
	"family_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "family_links" ADD CONSTRAINT "family_links_big_id_members_id_fk" FOREIGN KEY ("big_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "family_links" ADD CONSTRAINT "family_links_little_id_members_id_fk" FOREIGN KEY ("little_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_families" ADD CONSTRAINT "line_families_root_id_members_id_fk" FOREIGN KEY ("root_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_families" ADD CONSTRAINT "line_families_family_id_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."families"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "families_name_unique" ON "families" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "family_links_little_idx" ON "family_links" USING btree ("little_id");