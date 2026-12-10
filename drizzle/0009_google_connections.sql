CREATE TABLE "google_connections" (
	"account" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"refresh_token" text NOT NULL,
	"scopes" text[] NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"broken_at" timestamp with time zone,
	CONSTRAINT "google_connections_account" CHECK ("google_connections"."account" in ('sending', 'calendar'))
);
