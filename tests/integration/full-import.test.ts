import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  accountTypeValues,
  decodeCsv,
  guessMapping,
  mappedRows,
  readCsv,
} from "@/app/(app)/(shell)/members/import/read-csv.ts";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import {
  importPeople,
  previewPeopleImport,
  readInvitationsFrom,
} from "@/server/actions/import-people.ts";
import { downloadMembers } from "@/server/actions/member-download.ts";
import {
  previewMemberUpdate,
  updateMembers,
} from "@/server/actions/member-update.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { featureSwitches } from "@/server/db/schema.ts";
import { seed, seedAccountTypes, seedMembers } from "@/server/db/seed.ts";
import {
  openInvitations,
  sendInvitationBatch,
  sendInvitationEmail,
} from "@/server/email/invite.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  INVITATIONS_OPEN_KIND,
  INVITE_BATCH_KIND,
  INVITE_EMAIL_KIND,
  listInvitations,
} from "@/server/invitations.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { KINDS, madeUpExport, ODD } from "../../scripts/made-up-export.ts";
import { createTestDb } from "../support/db.ts";

// A whole chapter's APOonline export, mistakes included, taken through every
// step the chapter's own file goes through, as production does it in December.

const saved: Record<string, string | undefined> = {};
const ENV = ["APP_SWITCHES", "VERCEL_ENV", "BETTER_AUTH_URL"];
beforeEach(() => {
  for (const key of ENV) saved[key] = process.env[key];
  delete process.env.APP_SWITCHES;
  process.env.VERCEL_ENV = "production";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
  pinClock(new Date("2026-12-28T20:00:00Z"));
});
afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  unpinClock();
  clearSwitchCache();
});

const admin = { memberId: seedMembers[3].id };
const { active, pnm, associate, alumni } = seedAccountTypes;
const kinds = {
  Active: active.id,
  "Potential New Member": pnm.id,
  Associate: associate.id,
  Alum: alumni.id,
  "Leave of Absence": active.id,
  "": pnm.id,
  System: null,
};

/** The file as the import page reads it. */
function read(text: string) {
  const file = readCsv(decodeCsv(new TextEncoder().encode(text).buffer), 3000);
  if ("error" in file) throw new Error(file.error);
  return file.sheet;
}

async function chapter() {
  const t = await createTestDb();
  await seed(t.db, { today: "2026-12-28" });
  for (const name of ["invitations", "apoonline-import", "roster"]) {
    await t.db
      .insert(featureSwitches)
      .values({ name, state: "everyone" })
      .onConflictDoUpdate({
        target: featureSwitches.name,
        set: { state: "everyone" },
      });
  }
  clearSwitchCache();
  const rowsOf = async <T>(query: string) =>
    (await t.client.query<T>(query)).rows;

  async function importExport(text: string) {
    const sheet = read(text);
    const mapping = guessMapping(sheet, true);
    expect(accountTypeValues(sheet, mapping).sort()).toEqual(
      Object.keys(kinds).sort(),
    );
    const rows = mappedRows(sheet, mapping, true);
    const preview = await previewPeopleImport(t.db, admin, { rows, kinds });
    const result = await importPeople(t.db, admin, {
      id: randomUUID(),
      rows: rows.map((r) => ({ id: randomUUID(), ...r })),
      kinds,
    });
    if (!preview.ok || !result.ok) {
      throw new Error(JSON.stringify([preview, result]));
    }
    const of = (id: string) =>
      rows.flatMap((r, i) =>
        r.apoonline!["APOonline ID"] === id ? [preview.data.rows[i]!] : [],
      );
    return { preview: preview.data, result: result.data, of };
  }
  return { ...t, rowsOf, importExport };
}

it("imports a whole chapter with the right account types and nobody twice, however often it runs", async () => {
  const c = await chapter();
  const first = await c.importExport(madeUpExport());
  const results = (id: string) =>
    first.of(id).map((r) => (r as { result: string }).result);
  expect(results(ODD.system)).toEqual(["not-imported"]);
  expect(results(ODD.badEmail)).toEqual(["bad-email"]);
  expect(results(ODD.missingName)).toEqual(["missing-name"]);
  expect(results(ODD.sharedEmail.second)).toEqual(["duplicate"]);
  expect(results(ODD.repeatedRow)).toEqual(["ready", "duplicate"]);
  expect(results(ODD.hiddenLoginWithContact)).toEqual(["ready"]);
  // Only the name shows a second account is the same person.
  expect(first.of(ODD.secondAccount.second)).toMatchObject([
    {
      result: "no-email",
      warnings: expect.arrayContaining([
        "Same name as another row. Check they aren't the same person.",
      ]),
    },
  ]);

  const everyone = Object.values(KINDS).reduce((a, b) => a + b, 0);
  // Two rows can't be imported; the second account makes one more.
  const imported = everyone - 2 + 1;
  expect(first.result).toMatchObject({ imported, skipped: 5, updated: 0 });

  const people = () =>
    c.rowsOf<{ apoonline_id: string }>(
      "select apoonline_id, first_name, last_name, email, birthday_month, birthday_day from members where apoonline_id is not null",
    );
  const before = await people();
  expect(before).toHaveLength(imported);
  expect(before.find((p) => p.apoonline_id === ODD.spaces)).toMatchObject({
    first_name: "Liam",
    last_name: "García",
    email: "member9@example.com",
  });
  expect(before.find((p) => p.apoonline_id === ODD.isoBirthday)).toMatchObject({
    birthday_month: 2,
    birthday_day: 29,
  });
  const types = await c.rowsOf<{ id: string; n: number }>(
    `select a.account_type_id id, count(*)::int n from member_account_types a
       join members m on m.id = a.member_id
      where m.apoonline_id is not null group by 1`,
  );
  expect(Object.fromEntries(types.map((t) => [t.id, t.n]))).toEqual({
    // Two of the Actives can't be imported, and one has a second account.
    [active.id]: KINDS.Active - 2 + 1 + KINDS["Leave of Absence"],
    [pnm.id]: KINDS["Potential New Member"] + KINDS[""],
    [associate.id]: KINDS.Associate,
    [alumni.id]: KINDS.Alum,
  });

  // The same file again: the row it repeats must not break the update.
  const again = await c.importExport(madeUpExport());
  expect(again.result).toMatchObject({ imported: 0, updated: imported });
  expect(await people()).toHaveLength(imported);

  // The export taken later: one more person, and a new last name.
  const later = await c.importExport(madeUpExport({ later: true }));
  expect(later.result).toMatchObject({ imported: 1, updated: imported });
  await c.close();
});

it("warns when someone in the file has the name of a member invited by hand", async () => {
  const c = await chapter();
  const [avery] = seedMembers;
  const text = [
    "APOonline ID,First Name,Last Name,Login Email,Account Type",
    `1001,${avery.firstName.toUpperCase()},${avery.lastName},Hidden,Active`,
    "1002,Nobody,Else,Hidden,Active",
  ].join("\r\n");
  const sheet = read(text);
  const preview = await previewPeopleImport(c.db, admin, {
    rows: mappedRows(sheet, guessMapping(sheet, true), true),
    kinds,
  });
  expect(preview).toMatchObject({
    data: {
      rows: [
        {
          result: "no-email",
          warnings: [
            "Same name as someone who already has a profile. Check they aren't the same person.",
          ],
        },
        { result: "no-email", warnings: [] },
      ],
    },
  });
  await c.close();
});

it("emails nobody before January 1, then everyone with an email once, including the ones filled in from HQ's list", async () => {
  const c = await chapter();
  const { result } = await c.importExport(madeUpExport());
  expect(result.invitationsOn).toBe("2027-01-01");

  const list = await downloadMembers(c.db, admin, {});
  if (!list.ok) throw new Error(list.error);
  const sheet = read(list.data.csv);
  const columns = sheet.columns.map((col) => col.name);
  const email = columns.indexOf("Email");
  // An untouched download changes nothing.
  expect(
    await previewMemberUpdate(c.db, admin, { columns, rows: sheet.records }),
  ).toMatchObject({ data: { members: [], skipped: [] } });
  let filled = 0;
  const rows = sheet.records.map((r) =>
    r[email] ? r : r.with(email, `filled${++filled}@example.com`),
  );
  expect(filled).toBe(result.withoutEmail);
  const update = () =>
    updateMembers(c.db, admin, { id: randomUUID(), columns, rows });
  expect(await update()).toMatchObject({
    data: { updated: filled, invitations: filled, invitationsOn: "2027-01-01" },
  });
  expect(await update()).toMatchObject({
    data: { updated: 0, invitations: 0 },
  });

  const sent: string[] = [];
  const send = async ({
    emails,
  }: {
    emails: { to: { address: string } }[];
  }) => {
    sent.push(...emails.map((e) => e.to.address));
  };
  const deliver = () =>
    processOutbox(c.db, {
      [INVITE_EMAIL_KIND]: sendInvitationEmail(send),
      [INVITE_BATCH_KIND]: sendInvitationBatch(send),
      [INVITATIONS_OPEN_KIND]: openInvitations(),
    });
  for (const early of ["2026-12-28T20:05:00Z", "2027-01-01T07:59:59Z"]) {
    pinClock(new Date(early));
    expect(await deliver()).toEqual({ processed: 0, failed: 0 });
  }
  expect(sent).toEqual([]);

  // Someone imported by mistake and removed again is never emailed.
  const [removed] = await c.rowsOf<{ email: string }>(
    `update members set removed_at = '2026-12-29' where apoonline_id = '${ODD.spaces}' returning email`,
  );
  const invited = result.imported - 1;

  pinClock(new Date("2027-01-01T14:00:00Z"));
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(sent).toHaveLength(invited);
  expect(new Set(sent).size).toBe(invited);
  expect(sent).not.toContain(removed!.email);
  await deliver();
  expect(sent).toHaveLength(invited);
  await c.close();
});

it("dates someone without an email by the day they were imported, not the day invitations go out", async () => {
  const c = await chapter();
  await c.importExport(madeUpExport());
  const list = await listInvitations(c.db);
  const without = list.filter((r) => r.state === "no-email");
  expect(without.length).toBeGreaterThan(0);
  expect(new Set(without.map((r) => r.createdAt.toISOString()))).toEqual(
    new Set(["2026-12-28T20:00:00.000Z"]),
  );
  await c.close();
});

it("keeps accents in a file Excel saved in the Windows character set", () => {
  const windows = Uint8Array.from([
    ...Buffer.from("Name,Email\r\nJos"),
    0xe9,
    ...Buffer.from(" N"),
    0xfa,
    0xf1,
    ...Buffer.from("ez,jose@example.com\r\n"),
  ]);
  expect(readCsv(decodeCsv(windows.buffer))).toMatchObject({
    sheet: { records: [["José Núñez", "jose@example.com"]] },
  });
});

it("moves invitations that are waiting when the chapter's time zone is corrected", async () => {
  const c = await chapter();
  const setZone = async (timeZone: string) =>
    expect(
      await changeChapterSettings(c.db, admin, { timeZone }),
    ).toMatchObject({ ok: true });
  const dates = async () =>
    (
      await c.rowsOf<{ sent_at: Date; expires_at: Date }>(
        `select distinct i.sent_at, i.expires_at from invitations i
           join members m on m.id = i.member_id
          where m.apoonline_id is not null`,
      )
    ).map((r) => [r.sent_at.toISOString(), r.expires_at.toISOString()]);
  const others = () =>
    c.rowsOf(
      `select i.id, i.sent_at from invitations i
         join members m on m.id = i.member_id
        where m.apoonline_id is null order by i.id`,
    );
  const before = await others();

  await setZone("UTC");
  await c.importExport(madeUpExport());
  expect(await dates()).toEqual([
    ["2027-01-01T00:00:00.000Z", "2027-01-08T00:00:00.000Z"],
  ]);
  await setZone("America/Los_Angeles");
  // What the import page reads again when the officer comes back to it.
  expect(await readInvitationsFrom(c.db, admin, {})).toEqual({
    ok: true,
    data: { at: "2027-01-01T08:00:00.000Z", timeZone: "America/Los_Angeles" },
  });
  expect(await dates()).toEqual([
    ["2027-01-01T08:00:00.000Z", "2027-01-08T08:00:00.000Z"],
  ]);

  // Once they've gone out, a new zone leaves them alone.
  pinClock(new Date("2027-01-01T14:00:00Z"));
  await setZone("UTC");
  expect(await dates()).toEqual([
    ["2027-01-01T08:00:00.000Z", "2027-01-08T08:00:00.000Z"],
  ]);
  expect(await others()).toEqual(before);
  await c.close();
});
