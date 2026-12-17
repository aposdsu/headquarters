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
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_dropped_by_id_members_id_fk" FOREIGN KEY ("dropped_by_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_car_riders" ADD CONSTRAINT "event_car_riders_event_id_driver_id_event_cars_event_id_driver_id_fk" FOREIGN KEY ("event_id","driver_id") REFERENCES "public"."event_cars"("event_id","driver_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_cars" ADD CONSTRAINT "event_cars_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_cars" ADD CONSTRAINT "event_cars_driver_id_members_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;