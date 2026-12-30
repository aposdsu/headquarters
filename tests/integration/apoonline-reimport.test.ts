import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { importPeople } from "@/server/actions/import-people.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  grants,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

// Importing an APOonline export a second time: a member already in HQ keeps
// what they or an officer changed, gets what they didn't have yet, and gets
// the APOonline dates as the newer export has them.

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  pinClock(new Date("2027-02-10T20:00:00Z"));
});
const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  unpinClock();
  while (open.length) await open.pop()!.close();
});

it("fills only what a member doesn't have and refreshes the APOonline dates", async () => {
  const t = await createTestDb();
  open.push(t);
  const idOf = async (made: Promise<{ id: string }[]>) => (await made)[0]!.id;
  const term = await idOf(
    t.db
      .insert(terms)
      .values({
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      })
      .returning({ id: terms.id }),
  );
  const active = await idOf(
    t.db
      .insert(accountTypes)
      .values({ name: "Active" })
      .returning({ id: accountTypes.id }),
  );
  const officer = await idOf(
    t.db
      .insert(members)
      .values({ firstName: "Ola", lastName: "Officer" })
      .returning({ id: members.id }),
  );
  const role = await idOf(
    t.db.insert(roles).values({ name: "Importer" }).returning({ id: roles.id }),
  );
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role, permission: "invite-and-import-members" });
  await t.db
    .insert(grants)
    .values({ roleId: role, termId: term, memberId: officer });

  const row = (cells: Record<string, string>) => ({
    id: randomUUID(),
    name: "",
    email: "",
    apoonline: {
      "APOonline ID": "ao-reimport",
      "First Name": "Rey",
      "Last Name": "Import",
      "Login Email": "Hidden",
      "Account Type": "Active",
      ...cells,
    },
  });
  const run = (cells: Record<string, string>) =>
    importPeople(
      t.db,
      { memberId: officer },
      {
        id: randomUUID(),
        rows: [row(cells)],
        kinds: { Active: active },
      },
    );

  expect(
    await run({
      Nickname: "Rey",
      "Phone Number": "Hidden",
      "Date Last Logged In": "2026-01-05",
    }),
  ).toMatchObject({ ok: true, data: { imported: 1 } });
  const answers = async () =>
    Object.fromEntries(
      (
        await t.client.query<{ key: string; value: string }>(
          `select f.key, a.value from profile_answers a
             join profile_fields f on f.id = a.field_id`,
        )
      ).rows.map((r) => [r.key, r.value]),
    );
  // The member changes their nickname in HQ.
  await t.client.query(
    `update profile_answers set value = 'Ray'
       where field_id = (select id from profile_fields where key = 'nickname')`,
  );

  expect(
    await run({
      Nickname: "Reynard",
      "Phone Number": "+1 (619) 555-0134",
      "Date Last Logged In": "2026-12-01",
    }),
  ).toMatchObject({ ok: true, data: { imported: 0, updated: 1 } });
  expect(await answers()).toMatchObject({
    nickname: "Ray",
    "last-signed-in-apoonline": "2026-12-01",
  });
  const { rows } = await t.client.query<{ phone: string }>(
    "select phone from members where apoonline_id = 'ao-reimport'",
  );
  expect(rows).toEqual([{ phone: "+1 (619) 555-0134" }]);
});
