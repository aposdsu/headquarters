-- Every payment now names the one charge it's for. Payments recorded before
-- that named none and were spread over what each member had left to pay,
-- soonest due first. Each is split along that same order into one row per
-- charge it covered, so every charge's paid amount and every balance read as
-- they did. The first row keeps the payment's id; the others copy its date,
-- note and who recorded it, and when. Money past everything a member owed goes
-- on their last charge, so their balance doesn't change.
CREATE TEMP TABLE "payment_pieces" AS
WITH RECURSIVE
	"zone" AS (
		SELECT coalesce(
			(SELECT "value" FROM "chapter_settings" WHERE "name" = 'timeZone'),
			'UTC'
		) AS "name"
	),
	-- Each account type and the types it builds on, nearest first.
	"chain" AS (
		SELECT "id" AS "type_id", "id" AS "at", 0 AS "depth" FROM "account_types"
		UNION ALL
		SELECT c."type_id", t."builds_on_id", c."depth" + 1
		FROM "chain" c
		JOIN "account_types" t ON t."id" = c."at"
		WHERE t."builds_on_id" IS NOT NULL AND c."depth" < 100
	),
	-- A type's dues each term: its own amount, else the nearest it builds on.
	"usual" AS (
		SELECT DISTINCT ON (a."term_id", c."type_id")
			a."term_id", c."type_id", a."cents"
		FROM "chain" c
		JOIN "dues_amounts" a ON a."account_type_id" = c."at"
		ORDER BY a."term_id", c."type_id", c."depth"
	),
	"charges" AS (
		SELECT
			mat."member_id",
			mat."term_id" AS "dues_term_id",
			NULL::uuid AS "fee_id",
			NULL::uuid AS "late_fee_term_id",
			-- Changed dues never cost more than the account type pays.
			least(coalesce(md."cents", u."cents"), u."cents") AS "cents",
			dt."due_on" AS "due",
			0 AS "kind",
			(dt."set_at" AT TIME ZONE (SELECT "name" FROM "zone"))::date AS "added",
			t."name" || ' dues' AS "name"
		FROM "member_account_types" mat
		JOIN "dues_terms" dt ON dt."term_id" = mat."term_id"
		JOIN "terms" t ON t."id" = mat."term_id"
		JOIN "usual" u
			ON u."term_id" = mat."term_id" AND u."type_id" = mat."account_type_id"
		LEFT JOIN "member_dues" md
			ON md."member_id" = mat."member_id" AND md."term_id" = mat."term_id"
		UNION ALL
		SELECT
			mf."member_id", NULL, f."id", NULL, mf."cents",
			coalesce(f."due_on", (f."created_at" AT TIME ZONE (SELECT "name" FROM "zone"))::date),
			1,
			(f."created_at" AT TIME ZONE (SELECT "name" FROM "zone"))::date,
			f."name"
		FROM "member_fees" mf
		JOIN "fees" f ON f."id" = mf."fee_id"
		UNION ALL
		SELECT
			lf."member_id", NULL, NULL, lf."term_id", lf."cents", lf."due_on", 1,
			(lf."added_at" AT TIME ZONE (SELECT "name" FROM "zone"))::date,
			'Late fee'
		FROM "late_fees" lf
	),
	-- What's left on each charge after the payments that name it.
	"left" AS (
		SELECT c.*, greatest(c."cents" - coalesce((
			SELECT sum(p."cents")
			FROM "dues_payments" p
			WHERE p."member_id" = c."member_id"
				AND (p."dues_term_id" = c."dues_term_id"
					OR p."fee_id" = c."fee_id"
					OR p."late_fee_term_id" = c."late_fee_term_id")
		), 0), 0) AS "left"
		FROM "charges" c
	),
	-- Each charge in the order money went to it: soonest due, dues before fees
	-- and late fees, then the day it was added, then its name.
	"ordered" AS (
		SELECT l.*,
			row_number() OVER (
				PARTITION BY l."member_id"
				ORDER BY l."due", l."kind", l."added", l."name",
					coalesce(l."dues_term_id", l."fee_id", l."late_fee_term_id")
			) AS "pos",
			count(*) OVER (PARTITION BY l."member_id") AS "count"
		FROM "left" l
	),
	-- Each charge's share of the money as a span of cents. The last charge's
	-- has no end, so money past everything owed lands there.
	"charge_spans" AS (
		SELECT o.*,
			sum(o."left") OVER w - o."left" AS "from",
			CASE WHEN o."pos" = o."count" THEN NULL ELSE sum(o."left") OVER w END AS "to"
		FROM "ordered" o
		WINDOW w AS (PARTITION BY o."member_id" ORDER BY o."pos")
	),
	-- Each payment without a charge, as a span of cents, oldest first.
	"payment_spans" AS (
		SELECT p."id", p."member_id",
			sum(p."cents") OVER w - p."cents" AS "from",
			sum(p."cents") OVER w AS "to"
		FROM "dues_payments" p
		WHERE num_nonnulls(p."dues_term_id", p."fee_id", p."late_fee_term_id") = 0
		WINDOW w AS (PARTITION BY p."member_id" ORDER BY p."paid_on", p."recorded_at", p."id" ROWS UNBOUNDED PRECEDING)
	)
SELECT
	ps."id" AS "payment_id",
	c."dues_term_id", c."fee_id", c."late_fee_term_id",
	(least(ps."to", coalesce(c."to", ps."to")) - greatest(ps."from", c."from"))::integer AS "cents",
	row_number() OVER (PARTITION BY ps."id" ORDER BY c."pos") AS "nth"
FROM "payment_spans" ps
JOIN "charge_spans" c
	ON c."member_id" = ps."member_id"
	AND least(ps."to", coalesce(c."to", ps."to")) > greatest(ps."from", c."from");--> statement-breakpoint
INSERT INTO "dues_payments" (
	"id", "member_id", "cents", "paid_on", "note", "recorded_by_member_id",
	"recorded_at", "dues_term_id", "fee_id", "late_fee_term_id"
)
SELECT
	gen_random_uuid(), p."member_id", x."cents", p."paid_on", p."note",
	p."recorded_by_member_id", p."recorded_at",
	x."dues_term_id", x."fee_id", x."late_fee_term_id"
FROM "payment_pieces" x
JOIN "dues_payments" p ON p."id" = x."payment_id"
WHERE x."nth" > 1;--> statement-breakpoint
UPDATE "dues_payments" p
SET
	"cents" = x."cents",
	"dues_term_id" = x."dues_term_id",
	"fee_id" = x."fee_id",
	"late_fee_term_id" = x."late_fee_term_id"
FROM "payment_pieces" x
WHERE x."payment_id" = p."id" AND x."nth" = 1;--> statement-breakpoint
DROP TABLE "payment_pieces";--> statement-breakpoint
ALTER TABLE "dues_payments" DROP CONSTRAINT "dues_payments_one_charge";--> statement-breakpoint
-- A member who was never charged anything has nowhere to put an older
-- payment, so it keeps no charge. Every payment saved from here on names one.
ALTER TABLE "dues_payments" ADD CONSTRAINT "dues_payments_one_charge" CHECK (num_nonnulls("dues_payments"."dues_term_id", "dues_payments"."fee_id", "dues_payments"."late_fee_term_id") = 1) NOT VALID;--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM "dues_payments"
		WHERE num_nonnulls("dues_term_id", "fee_id", "late_fee_term_id") = 0
	) THEN
		ALTER TABLE "dues_payments" VALIDATE CONSTRAINT "dues_payments_one_charge";
	END IF;
END $$;
