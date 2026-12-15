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

// The audit log screen. Every e2e spec shares one seeded database that other
// specs also write audit entries into, so each test makes its own people and
// records, with names no other test uses, and finds its rows by those names.
// The screen is /admin/audit; its filters live in the address.
//
// Assumed labels: the filters are "Person" (a combobox), "Kind of change" and
// "Dates" (selects, with "Choose dates…" showing "From" and "To" date inputs).
// On desktop they sit in the page; on phones a "Filter" button opens a panel
// titled "Filter the audit log" whose green button reads "Show N changes".
// A desktop table paginates ("1–50 of 120", "Next"); phones read "50 of 120"
// and "Show 50 more". The chapter's time zone is Pacific.
//
// Kinds the tests rely on: the action "chapter-settings.change" is a Settings
// change and "members.add" is a Members and profiles change.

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

/** Opens the filters where the width keeps them: in the page, or in the phone's panel. */
async function filters(page: Page) {
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Filter/ }));
    return page.getByRole("dialog", { name: "Filter the audit log" });
  }
  return main(page);
}

async function applyFilters(page: Page) {
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Show \d+ changes?$/ }));
  }
}

async function pickPerson(page: Page, name: string) {
  const scope = await filters(page);
  const person = scope.getByRole("combobox", { name: "Person" });
  await person.fill(name);
  await click(page.getByRole("option", { name }));
}

test("Confirm an admin sees the latest changes first, each with who, what, which record and when in the chapter's time zone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const actor = await makeMember({ firstName: "Quinn", lastName: `Audit${t}` });
  await seed([
    { at: "2026-03-14T20:00:00Z", actorId: actor.id, record: `Old flyer ${t}` },
    // 16:41 UTC is 9:41 AM in Pacific time (daylight saving).
    { at: "2026-03-15T16:41:00Z", actorId: actor.id, record: `New flyer ${t}` },
  ]);
  await openAs(page, context, SEEDED.admin);
  await pickPerson(page, `Quinn Audit${t}`);
  await applyFilters(page);

  const m = main(page);
  await expect(m.getByRole("heading", { name: "Audit log" })).toBeVisible();
  const newest = m.getByText(`New flyer ${t}`).first();
  const oldest = m.getByText(`Old flyer ${t}`).first();
  await expect(newest).toBeVisible();
  await expect(oldest).toBeVisible();
  // The unfiltered list stays on screen until the filtered one replaces it, so
  // wait for the filtered pager before measuring both positions in one render.
  await expect(
    m.getByText(isPhone(page) ? "2 of 2" : "1–2 of 2", { exact: true }),
  ).toBeVisible();
  expect((await newest.boundingBox())!.y).toBeLessThan(
    (await oldest.boundingBox())!.y,
  );
  await expect(m.getByText(`Quinn Audit${t}`).first()).toBeVisible();
  await expect(m.getByText(`Renamed New flyer ${t}`).first()).toBeVisible();
  await expect(m.getByText("Mar 15, 9:41 AM").first()).toBeVisible();
  await shot(page, testInfo, "audit-log-latest-first");
});

test("Confirm filtering by person shows only that person's entries", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const a = await makeMember({ firstName: "Ana", lastName: `Filter${t}` });
  const b = await makeMember({ firstName: "Ben", lastName: `Filter${t}` });
  await seed([
    { at: "2026-03-15T16:00:00Z", actorId: a.id, record: `Ana record ${t}` },
    { at: "2026-03-15T17:00:00Z", actorId: b.id, record: `Ben record ${t}` },
  ]);
  await openAs(page, context, SEEDED.admin);
  await pickPerson(page, `Ana Filter${t}`);
  await applyFilters(page);

  const m = main(page);
  await expect(m.getByText(`Ana record ${t}`).first()).toBeVisible();
  await expect(m.getByText(`Ben record ${t}`)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(a.id));
  await shot(page, testInfo, "audit-log-filter-person");
});

test("Confirm filtering by kind of change shows only that kind", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const who = await makeMember({ firstName: "Kai", lastName: `Kind${t}` });
  await seed([
    {
      at: "2026-03-15T16:00:00Z",
      actorId: who.id,
      action: "chapter-settings.change",
      record: `Settings record ${t}`,
    },
    {
      at: "2026-03-15T17:00:00Z",
      actorId: who.id,
      action: "members.add",
      record: `Member record ${t}`,
    },
  ]);
  await openAs(page, context, SEEDED.admin);
  await pickPerson(page, `Kai Kind${t}`);
  const scope = await filters(page);
  await scope.getByLabel("Kind of change").selectOption({ label: "Settings" });
  await applyFilters(page);

  const m = main(page);
  await expect(m.getByText(`Settings record ${t}`).first()).toBeVisible();
  await expect(m.getByText(`Member record ${t}`)).toHaveCount(0);
  await shot(page, testInfo, "audit-log-filter-kind");
});

test("Confirm filtering by a date range shows only entries from those days", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const who = await makeMember({ firstName: "Dee", lastName: `Dates${t}` });
  await seed([
    { at: "2026-02-02T18:00:00Z", actorId: who.id, record: `February ${t}` },
    { at: "2026-03-10T18:00:00Z", actorId: who.id, record: `March ${t}` },
    { at: "2026-04-20T18:00:00Z", actorId: who.id, record: `April ${t}` },
  ]);
  await openAs(page, context, SEEDED.admin);
  await pickPerson(page, `Dee Dates${t}`);
  const scope = await filters(page);
  await scope.getByLabel("Dates").selectOption({ label: "Choose dates…" });
  await scope.getByLabel("From").fill("2026-03-01");
  await scope.getByLabel("To").fill("2026-03-31");
  await applyFilters(page);

  const m = main(page);
  await expect(m.getByText(`March ${t}`).first()).toBeVisible();
  await expect(m.getByText(`February ${t}`)).toHaveCount(0);
  await expect(m.getByText(`April ${t}`)).toHaveCount(0);
  await shot(page, testInfo, "audit-log-filter-dates");
});

test("Confirm with more entries than fit on a page the admin can load the next page", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const who = await makeMember({ firstName: "Pia", lastName: `Pages${t}` });
  const entries: Seed[] = Array.from({ length: 120 }, (_, i) => ({
    // Entry 000 is the oldest, entry 119 the newest.
    at: new Date(Date.UTC(2026, 2, 15, 0, i)).toISOString(),
    actorId: who.id,
    record: `Page record ${t} ${String(i).padStart(3, "0")}`,
  }));
  await seed(entries);
  await openAs(page, context, SEEDED.admin);
  await pickPerson(page, `Pia Pages${t}`);
  await applyFilters(page);

  const m = main(page);
  const newest = `Page record ${t} 119`;
  const fiftyFirst = `Page record ${t} 069`; // the 51st newest
  await expect(m.getByText(newest).first()).toBeVisible();
  await expect(m.getByText(fiftyFirst)).toHaveCount(0);

  if (isPhone(page)) {
    await expect(m.getByText("50 of 120")).toBeVisible();
    await click(m.getByRole("button", { name: "Show 50 more" }));
    await expect(m.getByText("100 of 120")).toBeVisible();
    await expect(m.getByText(fiftyFirst).first()).toBeVisible();
    await expect(m.getByText(newest).first()).toBeVisible();
  } else {
    await expect(m.getByText("1–50 of 120")).toBeVisible();
    await click(m.getByRole("button", { name: "Next" }));
    await expect(m.getByText("51–100 of 120")).toBeVisible();
    await expect(m.getByText(fiftyFirst).first()).toBeVisible();
    await expect(m.getByText(newest)).toHaveCount(0);
  }
  await shot(page, testInfo, "audit-log-next-page");
});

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
  await pickPerson(page, `Pat Reader${t}`);
  await applyFilters(page);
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
      /not found|don.t have permission|no permission/.test(text);
    expect(refused, `${path} refuses this member`).toBe(true);
    await expect(page.getByText(`Secret ${t}`)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Audit log" })).toHaveCount(
      0,
    );
  }
});
