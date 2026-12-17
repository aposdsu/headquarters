// Helpers for the Google Calendar specs: a member of its own in the e2e database, a
// connected Google Calendar for them, and the fake Google's control API
// (fake-google-server.ts, port 3103). Each test uses its own member and its
// own Google address, so parallel tests never share anything.
import { randomUUID } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { getDb } from "../../server/db/index.ts";
import { googleURL } from "../support/ports";
import { accounts, members, signInMethods } from "../../server/db/schema.ts";

export const FAKE = googleURL;
export const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];

/** The permission to add events to calendars the member owns. */
export const ADDING_SCOPE =
  "https://www.googleapis.com/auth/calendar.events.owned";

export type FakeCalendar = {
  id: string;
  name: string;
  events: {
    title: string;
    start: string;
    end: string;
    id?: string;
    description?: string;
    iCalUID?: string;
  }[];
};

/** A member with a sign-in, unique to the test. `address` is their Google account. */
export async function makeMember() {
  const tag = randomUUID().slice(0, 8);
  const email = `gcal-${tag}@example.test`;
  const userId = `user-gcal-${tag}`;
  const db = getDb();
  await db.insert(accounts).values({ id: userId, name: `Gwen ${tag}`, email });
  await db
    .insert(members)
    .values({ firstName: "Gwen", lastName: tag, email, accountId: userId });
  return { email, userId, address: `gcal-${tag}@example.com` };
}

/** Today's date in the chapter's time zone (America/Los_Angeles), as yyyy-mm-dd. */
export function today(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  }).format(new Date());
}

export function tomorrow(): string {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Two calendars with one all-day event each, today. */
export function twoCalendars(
  address: string,
  titles: { personal: string; classes: string },
): FakeCalendar[] {
  return [
    {
      id: address,
      name: "Personal",
      events: [{ title: titles.personal, start: today(), end: tomorrow() }],
    },
    {
      id: "cs-classes@group.calendar.google.com",
      name: "CS classes",
      events: [{ title: titles.classes, start: today(), end: tomorrow() }],
    },
  ];
}

async function post(path: string, body: unknown) {
  const response = await fetch(`${FAKE}${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw new Error(`The fake Google answered ${response.status}.`);
}

export const setGoogle = (address: string, calendars: FakeCalendar[]) =>
  post("/__fake/set", { address, calendars });
export const setMode = (address: string, mode: "ok" | "hang" | "500") =>
  post("/__fake/mode", { address, mode });
export const fakeGet = async <T>(path: string, address: string): Promise<T> =>
  (await fetch(`${FAKE}${path}?address=${encodeURIComponent(address)}`)).json();

/** Connects the member's Google Calendar as Better Auth would have stored it. */
export async function connect(
  userId: string,
  address: string,
  scopes: string[] = SCOPES,
) {
  const secret = process.env.BETTER_AUTH_SECRET!;
  await getDb()
    .insert(signInMethods)
    .values({
      id: `account-${randomUUID()}`,
      accountId: address,
      providerId: "google-calendar",
      userId,
      accessToken: await symmetricEncrypt({ key: secret, data: "stale" }),
      refreshToken: await symmetricEncrypt({
        key: secret,
        data: `refresh-${address}`,
      }),
      accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
      scope: scopes.join(","),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
}

/** Every table's rows as text, to look for anything HQ kept. */
export async function everythingKept(): Promise<string> {
  const client = getDb().$client;
  const tables = (
    await client.query(
      "select tablename from pg_tables where schemaname = 'public'",
    )
  ).rows.map((r: { tablename: string }) => r.tablename);
  let text = "";
  for (const name of tables) {
    const rows = await client.query(`select t::text as x from "${name}" t`);
    text += rows.rows.map((r: { x: string }) => r.x).join("\n") + "\n";
  }
  return text;
}

export async function connectionRows(userId: string): Promise<number> {
  const { rows } = await getDb().$client.query(
    "select 1 from account where user_id = $1 and provider_id = 'google-calendar'",
    [userId],
  );
  return rows.length;
}
