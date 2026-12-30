import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  auditLog,
  grants,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeMember, tag, THIS_TERM } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// The audit log screen. Every e2e spec shares one seeded database that other
// specs also write audit entries into, so each test makes its own people and
// records, with names no other test uses, and finds its rows by those names.
// The screen is /admin/audit; its filters live in the address.
//
// The table's own behavior (columns, sorting, filters, paging, the entry panel)
// is in audit-log-table.spec.ts. This file keeps who may open the screen.

needsDatabase();

const PATH = "/admin/audit";
const main = (page: Page) => page.getByRole("main");

type Seed = { at: string; actorId: string; action?: string; record: string };

async function seed(entries: Seed[]) {
  await getDb()
    .insert(auditLog)
    .values(
      entries.map((e) => ({
        at: new Date(e.at),
        actorMemberId: e.actorId,
        action: e.action ?? "groups.rename",
        summary: `Renamed ${e.record}`,
        recordType: "group",
        recordId: randomUUID(),
        recordName: e.record,
      })),
    );
}

async function openAs(
  page: Page,
  context: import("@playwright/test").BrowserContext,
  email: string,
) {
  await signIn(context, email);
  await page.goto(PATH);
}

/** A member with a sign-in whose only grant is "See the audit log" this term. */
async function makeReader(lastName: string) {
  const reader = await makeMember({ lastName, signIn: true });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Audit ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "see-the-audit-log" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: reader.id });
  return reader;
}

test("Confirm a member with 'See the audit log' alone can open it and sees entries", async ({
  context,
  page,
}) => {
  const t = tag();
  const reader = await makeReader(`Reader${t}`);
  await seed([
    { at: "2026-03-15T16:00:00Z", actorId: reader.id, record: `Readable ${t}` },
  ]);
  await openAs(page, context, reader.email);
  await main(page).getByRole("searchbox", { name: "Search" }).fill(t);
  await expect(main(page).getByText(`Readable ${t}`).first()).toBeVisible();
});

test("Confirm a member without 'See the audit log' is refused on the server and sees no entries", async ({
  context,
  page,
}) => {
  const t = tag();
  const actor = await makeMember({ lastName: `Hidden${t}` });
  await seed([
    { at: "2026-03-15T16:00:00Z", actorId: actor.id, record: `Secret ${t}` },
  ]);
  await signIn(context, SEEDED.plain);
  for (const path of [PATH, `${PATH}?person=${actor.id}`]) {
    const res = await page.goto(path);
    const text = (await page.locator("body").innerText()).toLowerCase();
    const refused =
      [403, 404].includes(res?.status() ?? 0) ||
      REFUSED_OR_NOT_FOUND.test(text);
    expect(refused, `${path} refuses this member`).toBe(true);
    await expect(page.getByText(`Secret ${t}`)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Audit log" })).toHaveCount(
      0,
    );
  }
});
