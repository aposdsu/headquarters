// Acceptance tests for the migration that makes every payment name exactly one
// charge. Vitest + PGlite.
//
// The migration is found by what it does, not by its number: the one file in
// drizzle/ that changes dues_payments_one_charge to "= 1". createTestDb() has
// already run every migration, so these tests put the old "<= 1" check back,
// insert payments with no charge the way the old code wrote them, run that
// migration's statements (split on the statement-breakpoint comment) and read
// what is left.
//
// It must split each payment with no charge into one row per charge it covers,
// in the order loadAccounts used to spread it: charges soonest due first (a fee
// with no due date uses the day it was added), dues before fees and late fees
// on the same day, after counting payments that already have a charge toward
// their own charges, and older payments first (paid date, then recorded time).
// The first row keeps the payment's id; every row copies paid_on, note,
// recorded_by_member_id and recorded_at; the rows add up to the payment.
// Money past everything a member owes goes on their last charge. A member with
// no charges keeps their payments as they are. Then the check is "= 1".
//
// Chapter time zone is UTC in these databases, and every date below is set
// explicitly, so no test depends on today.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function load(specifier: string): Promise<Any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

const migrations = path.join(import.meta.dirname, "../../drizzle");
const CHECK = "23514";

/** The statements of the one migration that makes the check "= 1". */
function theMigration() {
  const found = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      sql: readFileSync(path.join(migrations, file), "utf8"),
    }))
    .filter(({ sql }) =>
      /dues_payments_one_charge[^;]*?num_nonnulls\([^;)]*\)\s*=\s*1\b/i.test(
        sql,
      ),
    );
  expect(
    found.map((d) => d.file),
    "exactly one migration changes dues_payments_one_charge to = 1",
  ).toHaveLength(1);
  return found[0]!.sql
    .split("--> statement-breakpoint")
    .map((part) => part.trim())
    .filter(Boolean);
}

async function database() {
  const { createTestDb } = await load("tests/support/db.ts");
  const t: { db: Any; client: Any; close: () => Promise<void> } =
    await createTestDb();
  open.push(t);
  return t;
}

/** Puts back the check the old code ran under. */
async function oldCheck(client: Any) {
  await client.exec(
    "ALTER TABLE dues_payments DROP CONSTRAINT dues_payments_one_charge; ALTER TABLE dues_payments ADD CONSTRAINT dues_payments_one_charge CHECK (num_nonnulls(dues_term_id, fee_id, late_fee_term_id) <= 1)",
  );
}

async function migrate(client: Any) {
  for (const statement of theMigration()) await client.exec(statement);
}

/** The error code the database gives a statement, or null when it works. */
async function codeOf(client: Any, sql: string, params: unknown[] = []) {
  try {
    await client.query(sql, params);
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "unknown";
  }
}

/** Builders for the rows a member's account is made of. */
function builders(client: Any) {
  let n = 0;
  const one = async (sql: string, params: unknown[] = []) =>
    (await client.query(sql, params)).rows[0].id as string;
  const member = () => {
    n += 1;
    return one(
      "insert into members (first_name, last_name, email) values ('Test', $1, $2) returning id",
      [`Person${n}`, `person${n}@example.test`],
    );
  };
  const term = () =>
    one(
      "insert into terms (name, starts_on, ends_on) values ('Spring 2027', '2027-01-19', '2027-05-14') returning id",
    );
  /** A term whose dues are $cents for everyone of the returned account type. */
  const dues = async (termId: string, dueOn: string, cents: number) => {
    await client.query(
      "insert into dues_terms (term_id, due_on, set_at) values ($1, $2, '2027-01-20T17:00:00Z')",
      [termId, dueOn],
    );
    const type = await one(
      "insert into account_types (name) values ($1) returning id",
      [`Type ${(n += 1)}`],
    );
    await client.query(
      "insert into dues_amounts (term_id, account_type_id, cents) values ($1, $2, $3)",
      [termId, type, cents],
    );
    return type;
  };
  const owesDues = (memberId: string, termId: string, typeId: string) =>
    client.query(
      "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3)",
      [memberId, termId, typeId],
    );
  const fee = async (
    memberId: string,
    termId: string,
    name: string,
    cents: number,
    dueOn: string | null,
    createdAt: string,
  ) => {
    const id = await one(
      "insert into fees (id, term_id, name, due_on, created_at) values (gen_random_uuid(), $1, $2, $3, $4) returning id",
      [termId, name, dueOn, createdAt],
    );
    await client.query(
      "insert into member_fees (fee_id, member_id, cents) values ($1, $2, $3)",
      [id, memberId, cents],
    );
    return id;
  };
  const lateFee = (
    memberId: string,
    termId: string,
    cents: number,
    dueOn: string,
  ) =>
    client.query(
      "insert into late_fees (member_id, term_id, cents, due_on, unpaid_by, added_at) values ($1, $2, $3, $4, $4, $5)",
      [memberId, termId, cents, dueOn, `${dueOn}T17:00:00Z`],
    );
  /** A payment; give a charge column to make it a charged one. */
  const pay = (
    memberId: string,
    cents: number,
    paidOn: string,
    extra: {
      id?: string;
      recordedAt?: string;
      note?: string | null;
      by?: string | null;
      duesTermId?: string;
      feeId?: string;
    } = {},
  ) =>
    one(
      `insert into dues_payments (id, member_id, cents, paid_on, note, recorded_by_member_id, recorded_at, dues_term_id, fee_id)
       values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, coalesce($7::timestamptz, now()), $8, $9) returning id`,
      [
        extra.id ?? null,
        memberId,
        cents,
        paidOn,
        extra.note ?? null,
        extra.by ?? null,
        extra.recordedAt ?? null,
        extra.duesTermId ?? null,
        extra.feeId ?? null,
      ],
    );
  return { member, term, dues, owesDues, fee, lateFee, pay };
}

type Row = {
  id: string;
  cents: number;
  paid_on: string;
  note: string | null;
  recorded_by_member_id: string | null;
  recorded_at: Date;
  dues_term_id: string | null;
  fee_id: string | null;
  late_fee_term_id: string | null;
};

async function rowsOf(client: Any, memberId: string): Promise<Row[]> {
  return (
    await client.query(
      `select id, cents, paid_on::text as paid_on, note, recorded_by_member_id, recorded_at,
              dues_term_id, fee_id, late_fee_term_id
       from dues_payments where member_id = $1`,
      [memberId],
    )
  ).rows;
}
/** Which charge a row is for, by name. */
const chargeOfRow = (r: Row, fees: Record<string, string>) =>
  r.dues_term_id
    ? "dues"
    : r.late_fee_term_id
      ? "late fee"
      : Object.entries(fees).find(([, id]) => id === r.fee_id)?.[0];

/** What loadAccounts says each charge has been paid, and the balance. */
async function read(t: Any, memberId: string) {
  const { loadAccounts } = await load("server/dues.ts");
  const account = (await loadAccounts(t.db, [memberId])).get(memberId);
  return {
    paid: Object.fromEntries(
      account.charges.map((c: Any) => [c.name, c.paidCents]),
    ) as Record<string, number>,
    owed: account.owedCents as number,
  };
}

describe("the migration that makes every payment name one charge", () => {
  it("Confirm payments with no charge are split along soonest-due-first after charged payments count toward their own charges, oldest payment first, the first row keeps the payment's id, every row copies its details and adds up to its amount, and each charge's paid amount and the balance match the spread", async () => {
    const t = await database();
    const { client } = t;
    await oldCheck(client);
    const b = builders(client);

    const term = await b.term();
    const type = await b.dues(term, "2027-03-19", 8500);
    const treasurer = await b.member();
    const jordan = await b.member();
    await b.owesDues(jordan, term, type);
    // In soonest-due order: Retreat (Feb 20), the dues (Mar 19), the late fee
    // (Mar 25), Formal (no due date, added Apr 10).
    const retreat = await b.fee(
      jordan,
      term,
      "Retreat",
      4000,
      "2027-02-20",
      "2027-02-01T17:00:00Z",
    );
    await b.lateFee(jordan, term, 2500, "2027-03-25");
    const formal = await b.fee(
      jordan,
      term,
      "Formal",
      3000,
      null,
      "2027-04-10T17:00:00Z",
    );
    // Counted toward their own charges first: $10 of the Retreat, $30 of the dues.
    await b.pay(jordan, 1000, "2027-02-05", { feeId: retreat });
    await b.pay(jordan, 3000, "2027-02-06", { duesTermId: term });
    // No charge. The later one goes in first, so the order can't come from
    // insertion.
    const later = await b.pay(jordan, 6000, "2027-02-15", {
      note: "Venmo",
      by: treasurer,
      recordedAt: "2027-02-16T18:00:00Z",
    });
    const earlier = await b.pay(jordan, 5000, "2027-02-01", {
      note: "Cash",
      by: treasurer,
      recordedAt: "2027-02-02T15:30:00Z",
    });

    // Left on each charge after its own payments: Retreat $30, dues $55, late
    // fee $25, Formal $30. The earlier $50 covers the Retreat's $30 then $20
    // of the dues; the later $60 covers the dues' last $35 then the late fee's
    // $25. Formal gets nothing.
    await migrate(client);

    const rows = await rowsOf(client, jordan);
    const fees = { Retreat: retreat, Formal: formal };
    const part = (note: string) =>
      rows
        .filter((r) => r.note === note)
        .map((r) => [chargeOfRow(r, fees), r.cents])
        .sort();
    expect(part("Cash")).toEqual(
      [
        ["Retreat", 3000],
        ["dues", 2000],
      ].sort(),
    );
    expect(part("Venmo")).toEqual(
      [
        ["dues", 3500],
        ["late fee", 2500],
      ].sort(),
    );
    // The first row keeps the payment's id: the one on its first charge.
    expect(rows.find((r) => r.id === earlier)).toMatchObject({
      fee_id: retreat,
      cents: 3000,
    });
    expect(rows.find((r) => r.id === later)).toMatchObject({
      dues_term_id: term,
      cents: 3500,
    });
    for (const [note, paidOn, recordedAt, amount] of [
      ["Cash", "2027-02-01", "2027-02-02T15:30:00.000Z", 5000],
      ["Venmo", "2027-02-15", "2027-02-16T18:00:00.000Z", 6000],
    ] as const) {
      const mine = rows.filter((r) => r.note === note);
      for (const r of mine) {
        expect(r.paid_on).toBe(paidOn);
        expect(r.recorded_by_member_id).toBe(treasurer);
        expect(r.recorded_at.toISOString()).toBe(recordedAt);
        expect(
          [r.dues_term_id, r.fee_id, r.late_fee_term_id].filter(Boolean),
        ).toHaveLength(1);
      }
      expect(mine.reduce((s, r) => s + r.cents, 0)).toBe(amount);
    }
    expect(rows).toHaveLength(6);
    expect(rows.reduce((s, r) => s + r.cents, 0)).toBe(15000);

    // The numbers the spread gave, by hand: Retreat $10 + $30 = $40 of $40;
    // dues $30 + $20 + $35 = $85 of $85; late fee $25 of $25; Formal $0 of $30.
    // Charged $180, paid $150, owes $30.
    expect(await read(t, jordan)).toEqual({
      paid: {
        Retreat: 4000,
        "Spring 2027 dues": 8500,
        "Late fee": 2500,
        Formal: 0,
      },
      owed: 3000,
    });
  });

  it("Confirm a payment that fits on one charge stays one row with its id, and payments paid the same day are split oldest-recorded first", async () => {
    const t = await database();
    const { client } = t;
    await oldCheck(client);
    const b = builders(client);
    const term = await b.term();
    const type = await b.dues(term, "2027-03-19", 8500);
    const dana = await b.member();
    await b.owesDues(dana, term, type);
    const fee = await b.fee(
      dana,
      term,
      "Retreat",
      3000,
      "2027-02-20",
      "2027-02-01T17:00:00Z",
    );
    // Same paid date, so the recorded time decides. The later-recorded one
    // goes in first. The earlier $50 covers the Retreat's $30 and $20 of the
    // dues; the later $50 sits wholly on the dues.
    const late = await b.pay(dana, 5000, "2027-02-01", {
      recordedAt: "2027-02-01T18:00:00Z",
    });
    const early = await b.pay(dana, 5000, "2027-02-01", {
      recordedAt: "2027-02-01T10:00:00Z",
    });

    await migrate(client);

    const rows = await rowsOf(client, dana);
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.id === late)).toMatchObject({
      dues_term_id: term,
      fee_id: null,
      cents: 5000,
    });
    expect(rows.find((r) => r.id === early)).toMatchObject({
      fee_id: fee,
      cents: 3000,
    });
    expect(rows.find((r) => r.id !== late && r.id !== early)).toMatchObject({
      dues_term_id: term,
      cents: 2000,
    });
    // Dues $20 + $50 of $85, the Retreat $30 of $30; charged $115, paid $100.
    expect(await read(t, dana)).toEqual({
      paid: { Retreat: 3000, "Spring 2027 dues": 7000 },
      owed: 1500,
    });
  });

  it("Confirm money past everything a member owes goes on their last charge, and they owe nothing", async () => {
    const t = await database();
    const { client } = t;
    await oldCheck(client);
    const b = builders(client);
    const term = await b.term();
    const type = await b.dues(term, "2027-03-19", 8500);
    const casey = await b.member();
    await b.owesDues(casey, term, type);
    const fee = await b.fee(
      casey,
      term,
      "Retreat",
      4000,
      "2027-02-20",
      "2027-02-01T17:00:00Z",
    );
    // $150 against $125 owed: the Retreat's $40, then $110 on the dues, which
    // is due last, $25 more than they owe.
    const id = await b.pay(casey, 15000, "2027-02-01", { note: "Check" });

    await migrate(client);

    const rows = await rowsOf(client, casey);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === id)).toMatchObject({
      fee_id: fee,
      cents: 4000,
    });
    expect(rows.find((r) => r.id !== id)).toMatchObject({
      dues_term_id: term,
      cents: 11000,
      note: "Check",
    });
    // What's paid past one charge is never counted as less than nothing owed.
    expect((await read(t, casey)).owed).toBe(0);
  });

  it("Confirm a member with payments but no charges keeps them as they are, the migration doesn't fail, and then a payment with no charge or with two charges is refused", async () => {
    const t = await database();
    const { client } = t;
    await oldCheck(client);
    const b = builders(client);
    const robin = await b.member();
    const id = await b.pay(robin, 4000, "2027-02-01", { note: "Cash" });
    // Someone with charges, split in the same run.
    const term = await b.term();
    const type = await b.dues(term, "2027-03-19", 8500);
    const jordan = await b.member();
    await b.owesDues(jordan, term, type);
    await b.pay(jordan, 2000, "2027-02-01");
    const fee = await b.fee(
      jordan,
      term,
      "Retreat",
      4000,
      "2027-04-20",
      "2027-02-01T17:00:00Z",
    );

    await migrate(client);

    expect(await rowsOf(client, robin)).toEqual([
      expect.objectContaining({
        id,
        cents: 4000,
        note: "Cash",
        dues_term_id: null,
        fee_id: null,
        late_fee_term_id: null,
      }),
    ]);
    expect(await rowsOf(client, jordan)).toEqual([
      expect.objectContaining({ cents: 2000, dues_term_id: term }),
    ]);

    const insert = (columns: string, params: unknown[]) =>
      codeOf(
        client,
        `insert into dues_payments (id, member_id, cents, paid_on${columns}) values (gen_random_uuid(), $1, 1000, '2027-02-02'${params.map((_, i) => `, $${i + 2}`).join("")})`,
        [jordan, ...params],
      );
    expect(await insert("", [])).toBe(CHECK);
    expect(await insert(", dues_term_id, fee_id", [term, fee])).toBe(CHECK);
    // One charge is still fine.
    expect(await insert(", dues_term_id", [term])).toBeNull();
  });

  it("Confirm the check is = 1 once the migration has run, with nothing to split, and a payment with no charge can't be inserted", async () => {
    const t = await database();
    const { client } = t;
    await oldCheck(client);
    await migrate(client);
    const def = (
      await client.query(
        "select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'dues_payments_one_charge'",
      )
    ).rows[0].def as string;
    expect(def).toMatch(/=\s*1\b/);
    expect(def).not.toMatch(/<=/);
    const member = await builders(client).member();
    expect(
      await codeOf(
        client,
        "insert into dues_payments (id, member_id, cents, paid_on) values (gen_random_uuid(), $1, 1000, '2027-02-02')",
        [member],
      ),
    ).toBe(CHECK);
  });
});

describe("a payment's charge after the migration", () => {
  it("Confirm loadAccounts no longer spreads anything: a payment counts toward its own charge only, and a payment toward the dues never shows on a fee", async () => {
    const t = await database();
    const { client } = t;
    const b = builders(client);
    const term = await b.term();
    const type = await b.dues(term, "2027-03-19", 8500);
    const jordan = await b.member();
    await b.owesDues(jordan, term, type);
    // Due before the dues, so a spread would reach it first.
    await b.fee(
      jordan,
      term,
      "Retreat",
      4000,
      "2027-02-20",
      "2027-02-01T17:00:00Z",
    );
    await b.pay(jordan, 5000, "2027-02-10", { duesTermId: term });
    // The check refuses a payment with no charge now. Take it off to put one
    // in, as old data would be, and see that nothing is spread from it.
    await client.exec(
      "ALTER TABLE dues_payments DROP CONSTRAINT dues_payments_one_charge",
    );
    await b.pay(jordan, 3000, "2027-02-01");

    expect(await read(t, jordan)).toEqual({
      paid: { Retreat: 0, "Spring 2027 dues": 5000 },
      owed: 4500,
    });
  });
});
