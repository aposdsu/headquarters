CREATE TABLE "google_access" (
	"account" text NOT NULL,
	"token_hash" text NOT NULL,
	"broken_at" timestamp with time zone,
	"refused_at" timestamp with time zone,
	CONSTRAINT "google_access_account_token_hash_pk" PRIMARY KEY("account","token_hash"),
	CONSTRAINT "google_access_account" CHECK ("google_access"."account" in ('sending', 'calendar', 'files'))
);
