import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  accountTypeValues,
  decodeCsv,
  guessMapping,
  mappedRows,
  readCsv,
} from "@/app/(app)/(shell)/members/import/read-csv.ts";
import {
  importPeople,
  previewPeopleImport,
} from "@/server/actions/import-people.ts";
import { sendHeldInvitations } from "@/server/actions/invitations.ts";
import { downloadMembers } from "@/server/actions/member-download.ts";
import {
  previewMemberUpdate,
  updateMembers,
} from "@/server/actions/member-update.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { featureSwitches } from "@/server/db/schema.ts";
import { seed, seedAccountTypes, seedMembers } from "@/server/db/seed.ts";
import {
  sendInvitationBatch,
  sendInvitationEmail,
} from "@/server/email/invite.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  INVITE_BATCH_KIND,
  INVITE_EMAIL_KIND,
  listInvitations,
} from "@/server/invitations.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { KINDS, madeUpExport } from "../../scripts/made-up-export.ts";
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
    // The export has no ID, so a row is found by what the made-up file wrote in it.
    const of = (match: (cells: Record<string, string>) => boolean) =>
      rows.flatMap((r, i) =>
        match(r.apoonline!) ? [preview.data.rows[i]!] : [],
      );
    return { rows, preview: preview.data, result: result.data, of };
  }
  /** The members an import made: the ones HQ did not start with. */
  const imported = async () => {
    const seeded = new Set<string>(seedMembers.map((m) => m.id));
    return (
      await rowsOf<{
        id: string;
        first_name: string;
        last_name: string;
        email: string | null;
        birthday_month: number | null;
        birthday_day: number | null;
      }>(
        "select id, first_name, last_name, email, birthday_month, birthday_day from members",
      )
    ).filter((m) => !seeded.has(m.id));
  };
  return { ...t, rowsOf, imported, importExport };
}

const loginIs = (login: string) => (row: Record<string, string>) =>
  row["Login Email"] === login;

it("imports a whole chapter with the right account types and nobody twice", async () => {
  const c = await chapter();
  const first = await c.importExport(madeUpExport());
  const results = (match: (cells: Record<string, string>) => boolean) =>
    first.of(match).map((r) => (r as { result: string }).result);
  expect(results((row) => row["Account Type"] === "System")).toEqual([
    "not-imported",
  ]);
  expect(results(loginIs("member4@example"))).toEqual(["bad-email"]);
  expect(
    results((row) => row["Last Name"] === "" && row["First Name"] !== "System"),
  ).toEqual(["missing-name"]);
  expect(results(loginIs("Member2@Example.com"))).toEqual(["duplicate"]);
  expect(results(loginIs("member3@example.com"))).toEqual([
    "ready",
    "duplicate",
  ]);
  expect(
    results(
      (row) =>
        row["Login Email"] === "Hidden" &&
        row["Contact Email"] === "member6@example.com",
    ),
  ).toEqual(["ready"]);
  // Only the name shows a second account is the same person.
  const account = first.rows.find(
    (r) => r.apoonline!["Login Email"] === "member1@example.com",
  )!.apoonline!;
  expect(
    first.of(
      (row) =>
        row["First Name"] === account["First Name"] &&
        row["Last Name"] === account["Last Name"] &&
        row["Login Email"] === "Hidden",
    ),
  ).toMatchObject([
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
  expect(first.result).toMatchObject({ imported, skipped: 5 });

  const people = await c.imported();
  expect(people).toHaveLength(imported);
  expect(people.find((p) => p.email === "member9@example.com")).toMatchObject({
    first_name: "Liam",
    last_name: "García",
  });
  expect(
    people.filter((p) => p.birthday_month === 2 && p.birthday_day === 29),
  ).toHaveLength(1);
  const madeIds = new Set(people.map((p) => p.id));
  const types = (
    await c.rowsOf<{ id: string; member_id: string }>(
      "select account_type_id id, member_id from member_account_types",
    )
  ).filter((a) => madeIds.has(a.member_id));
  const counted: Record<string, number> = {};
  for (const { id } of types) counted[id] = (counted[id] ?? 0) + 1;
  expect(counted).toEqual({
    // Two of the Actives can't be imported, and one has a second account.
    [active.id]: KINDS.Active - 2 + 1 + KINDS["Leave of Absence"],
    [pnm.id]: KINDS["Potential New Member"] + KINDS[""],
    [associate.id]: KINDS.Associate,
    [alumni.id]: KINDS.Alum,
  });
  await c.close();
});

it("warns when someone in the file has the name of a member invited by hand", async () => {
  const c = await chapter();
  const [avery] = seedMembers;
  const text = [
    "First Name,Last Name,Login Email,Account Type,Date Registered",
    `${avery.firstName.toUpperCase()},${avery.lastName},Hidden,Active,2024-01-02`,
    "Nobody,Else,Hidden,Active,2024-01-03",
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
            "No email, and someone in APO App has the same name. Check they aren't the same person.",
          ],
        },
        { result: "no-email", warnings: [] },
      ],
    },
  });
  await c.close();
});

it("holds everyone's invitation after an import, then sends each person with an email once, including the ones filled in from HQ's list", async () => {
  const c = await chapter();
  const { result } = await c.importExport(madeUpExport());
  const made = await c.imported();
  const outboxRows = () =>
    c.rowsOf<{ kind: string }>(
      "select kind from outbox where kind like 'invite-email%'",
    );
  // Held: a record each, and nothing queued.
  expect(await outboxRows()).toEqual([]);
  const held = (await listInvitations(c.db)).filter((r) =>
    made.some((m) => m.id === r.memberId),
  );
  expect(held).toHaveLength(result.imported);
  expect(
    held.filter((r) => r.state === "held").length + result.withoutEmail,
  ).toBe(result.imported);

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
  expect(await update()).toMatchObject({ data: { updated: filled } });
  expect(await update()).toMatchObject({ data: { updated: 0 } });
  expect(await outboxRows()).toEqual([]);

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
    });
  expect(await deliver()).toEqual({ processed: 0, failed: 0 });
  expect(sent).toEqual([]);

  // Someone imported by mistake and removed again is never emailed.
  const [removed] = await c.rowsOf<{ email: string }>(
    "update members set removed_at = '2026-12-29' where email = 'member9@example.com' returning email",
  );
  const invited = result.imported - 1;

  expect(await sendHeldInvitations(c.db, admin, {})).toMatchObject({
    ok: true,
    data: { sent: invited },
  });
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(sent).toHaveLength(invited);
  expect(new Set(sent).size).toBe(invited);
  expect(sent).not.toContain(removed!.email);
  // Sending again finds nothing held.
  expect(await sendHeldInvitations(c.db, admin, {})).toMatchObject({
    data: { sent: 0 },
  });
  await deliver();
  expect(sent).toHaveLength(invited);
  await c.close();
});

it("dates someone without an email by the day they were imported", async () => {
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
