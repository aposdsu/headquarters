// Helpers for the System page spec. Not a test file.
//
// The fake Neon (fake-neon-server.ts) and the backups table are shared by the
// whole e2e run, so every test that changes either takes one database lock and
// puts both back before it lets go. The fake's port is the fifth after the
// app's: E2E_PORT (or 3100) plus 5.
import { randomUUID } from "node:crypto";
import { mergeTests, type BrowserContext, type Page } from "@playwright/test";
import pg from "pg";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { signIn, systemSessionCookies } from "../support/auth";
import { expect, test as base } from "../support/test";
import { test as googleTest } from "./google-connection-helpers";
import { makeMember } from "./roster-helpers";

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
     select 'e2e-system-page-' || gen_random_uuid(), 'hq-e2e-private', 'e2e', $2::bigint, 'image/png', now(), 'e2e', 'e2e'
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
  // The app keeps Neon's last answer for 30 seconds, so a test that changes
  // what Neon says would otherwise be shown the previous test's numbers.
  await getDb().$client.query(
    "delete from service_readings where service = 'neon-usage'",
  );
}

/** Changes what the fake Neon says while keeping the app's last kept answer. */
export async function changeFakeNeonOnly(state: Neon) {
  const res = await fetch(`${neonURL}/__fake/set`, {
    method: "POST",
    body: JSON.stringify(state),
  });
  expect(res.ok).toBe(true);
}

/** Makes the kept Neon answer a minute old, so opening System asks again. */
export async function ageKeptNeonAnswer() {
  await getDb().$client.query(
    "update service_readings set read_at = now() - interval '1 minute' where service = 'neon-usage'",
  );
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
// its admin rows away when it ends. System admins made with
// `signInAsSystemAdmin` are taken away then as well.
const ADMINS_LOCK = 40_000_078;
let adminsLock: Awaited<ReturnType<typeof takeLock>> | null = null;
let madeAdmins: string[] = [];
let madeSystemAdmins: string[] = [];

async function putAdminsBack() {
  for (const id of madeSystemAdmins) await removeSystemAdminRow(id);
  madeSystemAdmins = [];
  if (!adminsLock) return;
  const { $client } = getDb();
  for (const id of madeAdmins)
    await $client.query("delete from admins where member_id = $1", [id]);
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

/**
 * A chapter member with a sign-in, signed in on this browser. `admin` gives
 * them the admin role; `formerAdmin` gives it and takes it away again.
 */
export async function signInMember(
  context: BrowserContext,
  opts: { admin?: boolean; formerAdmin?: boolean },
) {
  const m = await makeMember({
    lastName: `System${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  const { $client } = getDb();
  if (opts.admin || opts.formerAdmin) {
    adminsLock ??= await takeLock(ADMINS_LOCK);
    madeAdmins.push(m.id);
    await $client.query("insert into admins (member_id) values ($1)", [m.id]);
  }
  if (opts.formerAdmin)
    await $client.query("delete from admins where member_id = $1", [m.id]);
  await signIn(context, m.email);
  return m;
}

// --- the system admin login -------------------------------------------------------

/** Letters only, so a made-up name is its own on every screen. */
function lettersOnly() {
  return randomUUID()
    .replace(/[^0-9a-f]/g, "")
    .slice(0, 8)
    .replace(/\d/g, (d) => "ghijklmnop"[Number(d)]);
}

export type SystemAdminOptions = {
  /** An admin from before names were: no first or last name, asked once on opening a system page. */
  unnamed?: boolean;
  firstName?: string;
  lastName?: string;
};

/**
 * Makes a system admin with a fresh email and two-step sign-in already set up
 * (the system pages open for nothing less). By default they already have a first
 * and last name, so the pages open straight away; pass `{ unnamed: true }` for
 * one from before names. Nothing is shared, so tests that make their own run
 * side by side.
 */
export async function makeSystemAdmin(
  email?: string,
  opts: SystemAdminOptions = {},
) {
  const address = email ?? `system-${randomUUID().slice(0, 8)}@example.test`;
  const id = randomUUID();
  const now = new Date();
  const firstName = opts.unnamed ? null : (opts.firstName ?? "Test");
  const lastName = opts.unnamed
    ? null
    : (opts.lastName ?? `Admin${lettersOnly()}`);
  await getDb().insert(systemAdmins).values({
    id,
    name: address,
    firstName,
    lastName,
    email: address,
    emailVerified: true,
    twoFactorEnabled: true,
    createdAt: now,
    updatedAt: now,
  });
  return {
    id,
    email: address,
    firstName,
    lastName,
    fullName: firstName ? `${firstName} ${lastName}` : null,
  };
}

/** Takes a test's system admin away again, with its sessions. */
export async function removeSystemAdminRow(id: string) {
  await getDb().delete(systemAdmins).where(eq(systemAdmins.id, id));
}

/** Signs the browser in as this system admin, without the sign-in page. */
export async function signInSystemAdmin(
  context: BrowserContext,
  email: string,
) {
  await context.addCookies(await systemSessionCookies(getDb(), email));
}

/**
 * Makes a system admin of the test's own and signs this browser in as them,
 * for a test that opens its own pages. They are taken away when the test ends
 * (a test that uses this file's `test`).
 */
export async function signInAsSystemAdmin(
  context: BrowserContext,
  opts: SystemAdminOptions = {},
) {
  const admin = await makeSystemAdmin(undefined, opts);
  madeSystemAdmins.push(admin.id);
  await signInSystemAdmin(context, admin.email);
  return admin;
}

/**
 * Makes a system admin of the test's own, signs in as them, runs `body` with the
 * browser on /system, and removes them afterwards.
 */
export async function asSystemAdmin(
  page: Page,
  body: (admin: Awaited<ReturnType<typeof makeSystemAdmin>>) => Promise<void>,
) {
  const admin = await makeSystemAdmin();
  try {
    await signInSystemAdmin(page.context(), admin.email);
    await page.goto("/system");
    await expect(page).toHaveURL(/\/system$/);
    await body(admin);
  } finally {
    await removeSystemAdminRow(admin.id);
  }
}

/**
 * Runs `body` with no member holding the admin role, as in a new copy of the
 * app, and puts every admin row back afterwards, failed or not. Holds the lock
 * the Admins tab's tests hold, so none of them runs meanwhile. Only for a spec
 * that runs alone, since the role is chapter-wide.
 */
export async function withoutAdmins(body: () => Promise<void>) {
  const lock = await takeLock(ADMINS_LOCK);
  const { $client } = getDb();
  const saved = (await $client.query("select * from admins")).rows as Record<
    string,
    unknown
  >[];
  try {
    await $client.query("truncate table admins");
    await body();
  } finally {
    await $client.query("truncate table admins");
    for (const row of saved) {
      const columns = Object.keys(row);
      await $client.query(
        `insert into admins (${columns.map((c) => `"${c}"`).join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        columns.map((c) => row[c]),
      );
    }
    await lock.release();
  }
}

const NAME_SETTINGS = "('name', 'logoFileKey')";

/**
 * Runs `body` with the chapter's name and logo as a new copy has them (no row
 * for either), and puts the rows back afterwards, failed or not.
 */
export async function withDefaultNameAndLogo(body: () => Promise<void>) {
  const { $client } = getDb();
  const saved = (
    await $client.query(
      `select name, value from chapter_settings where name in ${NAME_SETTINGS}`,
    )
  ).rows as { name: string; value: string }[];
  const clear = () =>
    $client.query(
      `delete from chapter_settings where name in ${NAME_SETTINGS}`,
    );
  try {
    await clear();
    await body();
  } finally {
    await clear();
    for (const row of saved)
      await $client.query(
        "insert into chapter_settings (name, value) values ($1, $2)",
        [row.name, row.value],
      );
  }
}

/**
 * Runs `read` with the browser at phone width, then puts the size back. The
 * Settings page lists its groups with summary lines only on a phone; a tablet
 * or computer opens Your account beside the sub-navigation.
 */
export async function atPhoneWidth<T>(
  page: Page,
  read: () => Promise<T>,
): Promise<T> {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    return await read();
  } finally {
    if (before) await page.setViewportSize(before);
  }
}

/**
 * Runs `body` with a new admin member who has the admin role and, when asked,
 * two-step sign-in set up. Holds the lock the Admins tab's tests hold while the
 * admin exists, and takes the admin away afterwards, failed or not.
 */
export async function withAdmin(
  opts: { twoStep?: boolean },
  body: (admin: {
    id: string;
    email: string;
    lastName: string;
    name: string;
  }) => Promise<void>,
) {
  const lock = await takeLock(ADMINS_LOCK);
  const { $client } = getDb();
  const m = await makeMember({
    lastName: `Admin${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  try {
    await $client.query("insert into admins (member_id) values ($1)", [m.id]);
    if (opts.twoStep)
      await $client.query(
        `update "user" set two_factor_enabled = true
          where id = (select account_id from members where id = $1)`,
        [m.id],
      );
    await body({
      id: m.id,
      email: m.email,
      lastName: m.lastName,
      name: `Pat ${m.lastName}`,
    });
  } finally {
    await $client.query("delete from admins where member_id = $1", [m.id]);
    await lock.release();
  }
}
