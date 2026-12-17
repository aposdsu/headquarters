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
ALTER TABLE "store_item_sizes" ADD CONSTRAINT "store_item_sizes_item_id_store_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."store_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_items" ADD CONSTRAINT "store_items_photo_file_id_stored_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."stored_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_orders" ADD CONSTRAINT "store_orders_item_id_store_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."store_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_orders_member_idx" ON "store_orders" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "store_orders_item_idx" ON "store_orders" USING btree ("item_id");