// Helpers for the closing specs. Every test makes its own organiser, closer, people
// and event, so parallel tests never share anything. Not a test file.
//
// Assumed markup, where the design gives no exact accessible name:
// - on the Close event page each person is a row (a table row on desktop, a list item
//   on a phone) holding their name, and the decision is a radio group of "Approved",
//   "Rejected" and "Excused" inside it;
// - the "..." button in a row is named "More actions" and opens a menu with the item
//   "Change credit...", which opens a dialog "Change credit" with one number field per
//   requirement (labelled with its name, in hours) and "Save credit".
import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  eventCheckIns,
  eventSignUps,
  grants,
  members,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { makeMember, THIS_TERM } from "./roster-helpers";
import { SEEDED, isPhone } from "./shell-helpers";

export const tag = () => randomUUID().replace(/-/g, "").slice(0, 6);
const MIN = 60_000;

export async function execId() {
  const [row] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  return row!.id;
}

/** A member with a sign-in and exactly these permissions this term. */
export async function officer(lastName: string, ...permissions: string[]) {
  const m = await makeMember({ lastName, signIn: true });
  if (permissions.length) {
    const db = getDb();
    const [role] = await db
      .insert(roles)
      .values({ name: `Closing ${tag()}` })
      .returning({ id: roles.id });
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role!.id, permission })),
      );
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: THIS_TERM, memberId: m.id });
  }
  return m;
}

/**
 * An event that ended 3 hours ago, with the given organiser, 1h of Service as the
 * main requirement and 2h of Fellowship as an extra one, and three people:
 * Approve, Reject and Excuse (last names tagged), who all signed up.
 */
export async function endedEvent(organiserId: string) {
  const t = tag();
  const db = getDb();
  const actor = { memberId: await execId() };
  const req = async (name: string) => {
    const r = await createRequirement(db, actor, {
      name: `${name} ${t}`,
      kind: "hours",
    });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return { id: r.data.id as string, name: `${name} ${t}` };
  };
  const service = await req("Service");
  const fellowship = await req("Fellowship");
  const { timeZone } = await getChapterSettings(db);
  const wall = (m: number) =>
    formatChapterTime(
      new Date(Date.now() + m * MIN),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  const title = `Closing ${t}`;
  const made = await createEvent(db, actor, {
    title,
    starts: wall(-300),
    ends: wall(-180),
    organiserId,
    attendCredit: [
      { requirementId: service.id, credit: "1h" },
      { requirementId: fellowship.id, credit: "2h" },
    ],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id as string;
  const person = async (first: string) => {
    const m = await makeMember({
      firstName: first,
      lastName: `Closing${t}`,
      signIn: false,
    });
    await db.insert(eventSignUps).values({ eventId: id, memberId: m.id });
    return { ...m, name: `${first} Closing${t}` };
  };
  const approve = await person("Approve");
  const reject = await person("Reject");
  const excuse = await person("Excuse");
  await db
    .insert(eventCheckIns)
    .values({ eventId: id, memberId: approve.id, method: "hand" });
  return { id, title, t, service, fellowship, approve, reject, excuse };
}

/** What closing gave, as a map from member id to [requirement id, minutes] pairs. */
export async function eventCredit(eventId: string) {
  const rows = await getDb()
    .select()
    .from(credits)
    .where(eq(credits.eventId, eventId));
  return rows.map((r) => ({
    memberId: r.memberId,
    requirementId: r.requirementId,
    amount: r.amount,
    source: r.source,
  }));
}

export async function sessionFor(
  browser: Browser,
  email: string,
): Promise<Page> {
  const context = await browser.newContext();
  await signIn(context, email);
  return context.newPage();
}

/** The row holding a person on the Close event page. */
export const personRow = (page: Page, name: string | RegExp) =>
  page.getByRole(isPhone(page) ? "listitem" : "row").filter({ hasText: name });
