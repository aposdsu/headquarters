// Helpers for the System page spec. Not a test file.
//
// The fake Neon (fake-neon-server.ts) and the backups table are shared by the
// whole e2e run, so every test that changes either takes one database lock and
// puts both back before it lets go. The fake's port is the fifth after the
// app's: E2E_PORT (or 3100) plus 5.
import { createHmac, randomUUID } from "node:crypto";
import { mergeTests, type BrowserContext, type Page } from "@playwright/test";
import pg from "pg";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts } from "../../server/db/schema.ts";
import { recoverSystemAdmin } from "../../server/recovery.ts";
import { signIn } from "../support/auth";
import { expect, test as base } from "../support/test";
import { test as googleTest } from "./google-connection-helpers";
import { makeMember } from "./roster-helpers";
import { click } from "./shell-helpers";

export const neonURL = `http://localhost:${Number(process.env.E2E_PORT || 3100) + 5}`;

const TODAY_UTC = "(now() at time zone 'utc')::date";

/** Sets how many calls QStash has made to HQ today (the test must hold `shared`). */
export async function setJobCalls(calls: number) {
  await getDb().$client.query(
    `insert into job_calls (day, calls) values (${TODAY_UTC}, $1)
     on conflict (day) do update set calls = excluded.calls`,
    [calls],
  );
}

/** Rows these tests add are all marked "e2e-system-page", so they can be removed. */
export async function addSentEmails(n: number) {
  await getDb().$client.query(
    `insert into email_sends (job_key, address, kind, sent_at)
     select 'e2e-system-page', 'p' || i || '@example.test', 'e2e', now()
     from generate_series(1, $1::int) i`,
    [n],
  );
}

/** `rows` confirmed stored files of `size` bytes each. */
export async function addStoredFiles(rows: number, size: number) {
  await getDb().$client.query(
    `insert into stored_files (key, bucket, kind, size, content_type, confirmed_at, belongs_to_type, belongs_to_id)
     select 'e2e-system-page-' || gen_random_uuid(), 'hq-e2e-private', 'e2e', $2::int, 'image/png', now(), 'e2e', 'e2e'
     from generate_series(1, $1::int)`,
    [rows, size],
  );
}

async function removeAdded() {
  const { $client } = getDb();
  await $client.query(
    "delete from email_sends where job_key = 'e2e-system-page'",
  );
  await $client.query(
    "delete from stored_files where key like 'e2e-system-page-%'",
  );
}

const STATE_LOCK = 40_000_039;
const SYSTEM_ADMIN_LOCK = 40_000_038;

export type Neon = {
  hours?: number;
  transferBytes?: number;
  periodDaysAgo?: number;
  mode?: "ok" | "500" | "malformed" | "hang";
};

export async function setNeon(state: Neon) {
  const res = await fetch(`${neonURL}/__fake/set`, {
    method: "POST",
    body: JSON.stringify(state),
  });
  expect(res.ok).toBe(true);
}

export async function neonReads(): Promise<number> {
  return (
    (await (await fetch(`${neonURL}/__fake/reads`)).json()) as { reads: number }
  ).reads;
}

/** Replaces every backup row with ones finished this many hours ago (none for []). */
export async function setBackups(hoursAgo: number[]) {
  const { $client } = getDb();
  await $client.query("delete from backups");
  for (const [i, h] of hoursAgo.entries()) {
    // Five minutes over, so "30 hours ago" reads the same rounded or cut off.
    await $client.query(
      `insert into backups (object_key, finished_at) values ($1, now() - ($2 * interval '1 minute'))`,
      [`e2e-system-page-${randomUUID()}-${i}.sql.gpg`, h * 60 + 5],
    );
  }
}

/**
 * An advisory lock on a connection of its own: the app's pool has two
 * connections, and a test holding two locks would leave it none to query with.
 */
async function takeLock(key: number) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("select pg_advisory_lock($1)", [key]);
  return { release: () => client.end() };
}

type Pool = {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
};

/** A test that owns the fake Neon and the backups table until it ends. */
// The Admins tab's tests expect the seeded admin to be the only one, and hold
// this lock for that. A test here that adds an admin holds it too, and takes
// its admin and grant rows away when it ends.
const ADMINS_LOCK = 40_000_078;
let adminsLock: Awaited<ReturnType<typeof takeLock>> | null = null;
let madeAdmins: string[] = [];

async function putAdminsBack() {
  if (!adminsLock) return;
  const { $client } = getDb();
  for (const id of madeAdmins) {
    await $client.query("delete from system_grants where member_id = $1", [id]);
    await $client.query("delete from admins where member_id = $1", [id]);
  }
  madeAdmins = [];
  await adminsLock.release();
  adminsLock = null;
}

const systemTest = base.extend<{ shared: void; tidy: void }>({
  tidy: [
    async ({}, use) => {
      await use();
      await putAdminsBack();
    },
    { auto: true },
  ],
  shared: [
    async ({}, use) => {
      if (!process.env.DATABASE_URL) {
        if (process.env.CI) throw new Error("CI must set DATABASE_URL");
        base.skip(true, "Needs DATABASE_URL (a seeded Postgres).");
      }
      const lock = await takeLock(STATE_LOCK);
      const client = getDb().$client as unknown as Pool;
      let saved: Record<string, unknown>[] = [];
      let jobCalls: Record<string, unknown>[] = [];
      try {
        saved = (
          await client.query("select object_key, finished_at from backups")
        ).rows;
        await setNeon({
          hours: 10,
          transferBytes: 0,
          periodDaysAgo: 10,
          mode: "ok",
        });
        await removeAdded();
        jobCalls = (
          await client.query(
            `delete from job_calls where day = ${TODAY_UTC} returning day::text, calls`,
          )
        ).rows;
        await use();
      } finally {
        await setNeon({
          hours: 10,
          transferBytes: 0,
          periodDaysAgo: 10,
          mode: "ok",
        });
        await client.query(`delete from job_calls where day = ${TODAY_UTC}`);
        for (const row of jobCalls)
          await client.query(
            "insert into job_calls (day, calls) values ($1, $2)",
            [row.day, row.calls],
          );
        await removeAdded();
        await client.query("delete from backups");
        for (const row of saved)
          await client.query(
            "insert into backups (object_key, finished_at) values ($1, $2)",
            [row.object_key, row.finished_at],
          );
        await lock.release();
      }
    },
    { auto: false, timeout: 600_000 },
  ],
});

// The Google connection tests' lock comes along: they break HQ's accounts, which
// this page reports, so no test here runs while one of them does.
export const test = mergeTests(googleTest, systemTest);

/** A chapter member with a sign-in, signed in on this browser. */
export async function signInMember(
  context: BrowserContext,
  opts: { admin?: boolean; grant?: boolean | "removed-admin" },
) {
  const m = await makeMember({
    lastName: `System${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  const { $client } = getDb();
  if (opts.admin || opts.grant === "removed-admin") {
    adminsLock ??= await takeLock(ADMINS_LOCK);
    madeAdmins.push(m.id);
    await $client.query("insert into admins (member_id) values ($1)", [m.id]);
  }
  if (opts.grant)
    await $client.query(
      "insert into system_grants (member_id, permission) values ($1, 'see-the-system-page')",
      [m.id],
    );
  if (opts.grant === "removed-admin")
    await $client.query("delete from admins where member_id = $1", [m.id]);
  await signIn(context, m.email);
  return m;
}

// --- the system admin login: password, two-step setup, backup codes ----------------

function base32Decode(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of text.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret: string): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * Takes the system admin login for the test (there is only one), resets it,
 * signs in through the page and finishes two-step setup. Runs `body` with the
 * browser on /system, and lets the login go afterwards.
 */
export async function asSystemAdmin(page: Page, body: () => Promise<void>) {
  const db = getDb();
  const lock = await takeLock(SYSTEM_ADMIN_LOCK);
  try {
    const [existing] = await db
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.isSystemAdmin, true));
    const made = existing
      ? await recoverSystemAdmin(db, { reset: true })
      : await recoverSystemAdmin(db, {
          email: `system-${randomUUID().slice(0, 8)}@example.test`,
        });
    // Sign-in is limited per client address, so each run comes from a new one.
    await page.context().setExtraHTTPHeaders({
      "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
    });
    await page.goto("/system/sign-in");
    await page.getByLabel("Email").fill(made.email);
    await page.getByLabel("Password", { exact: true }).fill(made.password);
    await click(page.getByRole("button", { name: "Sign in", exact: true }));
    await expect(
      page.getByRole("heading", { name: "Set up two-step sign-in" }),
    ).toBeVisible();
    const app = page.getByRole("link", { name: "Add to authenticator app" });
    const secret = (await app.count())
      ? new URL((await app.getAttribute("href")) ?? "").searchParams.get(
          "secret",
        )!
      : (await page.locator("body").innerText()).match(/\b[A-Z2-7]{16,}\b/)![0];
    await page.getByLabel("Code", { exact: true }).fill(totp(secret));
    await click(page.getByRole("button", { name: "Verify" }));
    await expect(
      page.getByRole("heading", { name: "Save your backup codes" }),
    ).toBeVisible();
    await page
      .getByRole("checkbox", { name: "I've saved my backup codes" })
      .check();
    await click(page.getByRole("button", { name: "Continue" }));
    await expect(page).toHaveURL(/\/system$/);
    await body();
  } finally {
    await lock.release();
  }
}
