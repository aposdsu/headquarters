import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  invitations,
  memberAccountTypes,
  members,
  profileAnswers,
} from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import {
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  invitationExpiry,
  newInvitationToken,
} from "../invitations.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import {
  NEVER_IMPORTED,
  readExportRow,
  type ExportPerson,
} from "../members/apoonline-export.ts";
import { loadAccess } from "../permissions/check.ts";
import { listProfileFields } from "../profile-fields.ts";
import { termForToday } from "../terms.ts";
import {
  defineAction,
  defineRead,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";
import { checkAnswer } from "./members.ts";
import { randomUUID } from "node:crypto";

// Importing a spreadsheet of people into the invitation list. The browser
// reads the file and sends only the mapped cells; HQ never receives or keeps
// the file. An APOonline member export comes through here too: its rows carry
// the export's cells, fill the built-in profile fields, take the account type
// the officer matched to their Account Type, and find the members a previous
// import made by their APOonline ID. Placeholder copy throughout, not yet
// worded by the designer.

/** The most people one import takes. */
export const MAX_IMPORT_ROWS = 1000;

export type ImportResult =
  | "ready"
  | "no-email"
  | "bad-email"
  | "missing-name"
  | "duplicate"
  // An APOonline row whose Account Type isn't brought across.
  | "not-imported"
  // An APOonline row for a member an earlier import made.
  | "existing";

const cell = z.string().max(1000);
const rowShape = {
  name: cell,
  email: cell,
  // An APOonline export row's cells, keyed by the export's headings, "Hidden"
  // as written. The row is read from these alone.
  apoonline: z.record(z.string().max(100), cell).optional(),
};
// For APOonline rows: the account type matched to each Account Type value
// ("" for a blank one), null for "Don't import".
const kindsShape = z.record(z.string().max(100), z.uuid().nullable());
type Kinds = z.infer<typeof kindsShape>;
type Row = { name: string; email: string; apoonline?: Record<string, string> };

/**
 * A full name as a first and last name: the last word is the last name and the
 * rest is the first name. Null when either is missing or over 50 characters.
 */
export function splitName(
  raw: string,
): { firstName: string; lastName: string } | null {
  const words = raw.trim().split(/\s+/);
  if (words.length < 2) return null;
  const lastName = words[words.length - 1];
  const firstName = words.slice(0, -1).join(" ");
  return firstName.length > 50 || lastName.length > 50
    ? null
    : { firstName, lastName };
}

const validEmail = (address: string) =>
  address.length <= 254 && z.email().safeParse(address).success;

type Person = {
  name: { firstName: string; lastName: string } | null;
  email: string;
  /** The export row, for an APOonline row. */
  apoonline: ExportPerson | null;
};

function readRow(row: Row): Person {
  if (!row.apoonline) {
    return {
      name: splitName(row.name),
      email: row.email.trim(),
      apoonline: null,
    };
  }
  const p = readExportRow(row.apoonline);
  const named =
    p.firstName &&
    p.lastName &&
    p.firstName.length <= 50 &&
    p.lastName.length <= 50;
  return {
    name: named ? { firstName: p.firstName, lastName: p.lastName } : null,
    email: p.email,
    apoonline: p,
  };
}

/**
 * What would happen to each row. A problem is reported once, in this order:
 * an Account Type that isn't brought across, a member already in HQ, missing
 * name, bad email, duplicate. An address or APOonline ID counts as taken by
 * the first row that could be imported with it, or by a member who already
 * has it.
 */
async function checkRows(
  db: Database,
  people: Person[],
  kinds: Kinds | undefined,
): Promise<ImportResult[]> {
  const addresses = [
    ...new Set(people.map((p) => p.email.toLowerCase()).filter(validEmail)),
  ];
  const taken = new Set<string>();
  if (addresses.length > 0) {
    const found = await db
      .select({ address: sql<string>`lower(${members.email})` })
      .from(members)
      .where(inArray(sql`lower(${members.email})`, addresses));
    for (const f of found) taken.add(f.address);
  }
  const known = await apoonlineMembers(db, people);
  const seen = new Set<string>();
  return people.map((person) => {
    const id = person.apoonline?.apoonlineId;
    if (person.apoonline) {
      const kind = person.apoonline.kind;
      if (kind === NEVER_IMPORTED || !kinds?.[kind]) return "not-imported";
      if (id && known.has(id)) return "existing";
    }
    if (!person.name) return "missing-name";
    const address = person.email.toLowerCase();
    if (address && !validEmail(address)) return "bad-email";
    if ((address && taken.has(address)) || (id && seen.has(id))) {
      return "duplicate";
    }
    if (address) taken.add(address);
    if (id) seen.add(id);
    return address ? "ready" : "no-email";
  });
}

/** The members already in HQ for the rows' APOonline IDs, by that ID. */
async function apoonlineMembers(db: Database, people: Person[]) {
  const ids = people.flatMap((p) => p.apoonline?.apoonlineId || []);
  if (ids.length === 0) return new Map<string, string>();
  const found = await db
    .select({ id: members.id, apoonlineId: members.apoonlineId })
    .from(members)
    .where(inArray(members.apoonlineId, ids));
  return new Map(found.map((f) => [f.apoonlineId!, f.id]));
}

/** APOonline rows need their own switch on, as well as the import's. */
async function checkApoonlineSwitch(db: Database, actor: Actor, rows: Row[]) {
  if (!rows.some((r) => r.apoonline)) return;
  const access = await loadAccess(db, actor.memberId);
  if (!(await isOn(db, "apoonline-import", access))) {
    throw new NotFound("The APOonline import");
  }
}

const importable = (result: ImportResult) =>
  result === "ready" || result === "no-email";

/** What an import would do, for the preview: nothing is saved. */
export const previewPeopleImport = defineRead({
  input: z.object({
    rows: z.array(z.object(rowShape)).min(1).max(MAX_IMPORT_ROWS),
    kinds: kindsShape.optional(),
  }),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ db, actor, input }) => {
    await checkApoonlineSwitch(db, actor, input.rows);
    const results = await checkRows(db, input.rows.map(readRow), input.kinds);
    const noEmail = results.filter((r) => r === "no-email").length;
    const ready = results.filter(importable).length;
    const existing = results.filter((r) => r === "existing").length;
    return {
      rows: results.map((result) => ({ result })),
      ready,
      noEmail,
      existing,
      wontImport: results.length - ready - existing,
    };
  },
});

/**
 * Makes a member and an invitation for every row that can be imported and
 * queues their emails in batches. A person without an email gets a record and
 * an invitation whose link nobody has, so nothing is sent until an officer
 * adds their email. An APOonline row for a member already in HQ fills in only
 * what they don't have yet, and refreshes the APOonline dates.
 */
export const importPeople = defineAction({
  name: "invitations.import",
  input: z.object({
    // Made once per import by the page, so a double submit imports once.
    id: z.uuid(),
    // Each row's id is made when the page reads the file, so a retry sends the
    // same ids and finds the people already made.
    rows: z
      .array(z.object({ id: z.uuid(), ...rowShape }))
      .min(1)
      .max(MAX_IMPORT_ROWS),
    // The account type for plain rows.
    accountTypeId: z.uuid("Choose their account type.").optional(),
    kinds: kindsShape.optional(),
  }),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ tx, actor, input }) => {
    await checkApoonlineSwitch(tx, actor, input.rows);
    const done = await tx
      .select({ id: members.id })
      .from(members)
      .where(
        inArray(
          members.id,
          input.rows.map((r) => r.id),
        ),
      );
    const madeBefore = new Set(done.map((d) => d.id));
    const rows = input.rows
      .filter((r) => !madeBefore.has(r.id))
      .map((r) => ({ id: r.id, ...readRow(r) }));
    const results = await checkRows(tx, rows, input.kinds);
    const people = rows.flatMap((row, i) =>
      importable(results[i]) ? [{ ...row, ...row.name! }] : [],
    );
    const known = await apoonlineMembers(tx, rows);
    const matched = rows.flatMap((row, i) =>
      results[i] === "existing"
        ? [
            {
              ...row.apoonline!,
              memberId: known.get(row.apoonline!.apoonlineId)!,
            },
          ]
        : [],
    );
    const withEmail = people.filter((p) => p.email);
    const skipped = rows.length - people.length - matched.length;
    if (people.length === 0 && matched.length === 0) {
      return { imported: 0, withoutEmail: 0, skipped, updated: 0 };
    }

    const term = await termForToday(tx);
    if (!term) {
      throw new InvalidInput(
        "accountTypeId",
        "Set up this term before adding members.",
      );
    }
    const typeOf = (p: { apoonline: ExportPerson | null }) => {
      const id = p.apoonline
        ? input.kinds?.[p.apoonline.kind]
        : input.accountTypeId;
      if (!id) {
        throw new InvalidInput("accountTypeId", "Choose their account type.");
      }
      return id;
    };
    const typeIds = [
      ...new Set([
        ...people.map(typeOf),
        ...matched.map((m) => typeOf({ apoonline: m })),
      ]),
    ];
    const types = await tx
      .select({ id: accountTypes.id })
      .from(accountTypes)
      .where(
        and(inArray(accountTypes.id, typeIds), isNull(accountTypes.deletedAt)),
      );
    if (types.length < typeIds.length) throw new NotFound("That status");

    const fill = await profileFiller(tx);
    if (people.length > 0) {
      await tx.insert(members).values(
        people.map((p) => ({
          id: p.id,
          firstName: p.firstName,
          lastName: p.lastName,
          email: p.email || null,
          ...(p.apoonline ? fill.columns(p.apoonline) : {}),
        })),
      );
      await tx.insert(memberAccountTypes).values(
        people.map((p) => ({
          memberId: p.id,
          termId: term.id,
          accountTypeId: typeOf(p),
        })),
      );
      const answers = people.flatMap((p) =>
        p.apoonline ? fill.answers(p.id, p.apoonline) : [],
      );
      if (answers.length > 0) await tx.insert(profileAnswers).values(answers);
    }

    for (const m of matched) {
      const columns = fill.columns(m);
      // Only what the member doesn't have yet: HQ's own edits win.
      await tx
        .update(members)
        .set(
          Object.fromEntries(
            Object.entries(columns).map(([key, value]) => [
              key,
              sql`coalesce(${members[key as keyof typeof columns]}, ${value})`,
            ]),
          ),
        )
        .where(eq(members.id, m.memberId));
      await tx
        .insert(memberAccountTypes)
        .values({
          memberId: m.memberId,
          termId: term.id,
          accountTypeId: typeOf({ apoonline: m }),
        })
        .onConflictDoNothing();
      for (const answer of fill.answers(m.memberId, m)) {
        const refreshed = fill.importOnly.has(answer.fieldId);
        await tx
          .insert(profileAnswers)
          .values(answer)
          .onConflictDoUpdate({
            target: [profileAnswers.memberId, profileAnswers.fieldId],
            // A blank answer is filled; one the member gave is kept, except
            // the APOonline dates, which only an import writes.
            set: {
              value: refreshed
                ? answer.value
                : sql`coalesce(${profileAnswers.value}, ${answer.value})`,
            },
          });
      }
    }

    if (people.length > 0) {
      const sentAt = now();
      const links = people.map((p) => ({ person: p, ...newInvitationToken() }));
      const made = await tx
        .insert(invitations)
        .values(
          links.map((l) => ({
            memberId: l.person.id,
            tokenHash: l.tokenHash,
            sentAt,
            expiresAt: invitationExpiry(sentAt),
            invitedByMemberId: actor.memberId,
          })),
        )
        .returning({ id: invitations.id, memberId: invitations.memberId });
      const invitationOf = new Map(made.map((m) => [m.memberId, m.id]));

      const toEmail = links
        .filter((l) => l.person.email)
        .map((l) => ({
          invitationId: invitationOf.get(l.person.id)!,
          sendId: randomUUID(),
          token: l.token,
        }));
      for (let n = 0; n * INVITE_BATCH_SIZE < toEmail.length; n++) {
        await queueSideEffect(tx, {
          key: `${INVITE_BATCH_KIND}:${input.id}:${n}`,
          kind: INVITE_BATCH_KIND,
          payload: {
            batchId: `${input.id}:${n}`,
            invitations: toEmail.slice(
              n * INVITE_BATCH_SIZE,
              (n + 1) * INVITE_BATCH_SIZE,
            ),
          },
        });
      }
    }
    return {
      imported: people.length,
      withoutEmail: people.length - withEmail.length,
      skipped,
      updated: matched.length,
    };
  },
  audit: (input, result) =>
    result.imported + result.updated === 0
      ? null
      : {
          summary: "Imported people from a spreadsheet",
          recordType: "import",
          recordId: input.id,
          recordName: [
            `${result.imported} ${result.imported === 1 ? "person" : "people"}`,
            ...(result.updated ? [`${result.updated} already in HQ`] : []),
          ].join(", "),
        },
});

/**
 * How an APOonline row fills a member's own columns and their built-in
 * profile fields. A value that wouldn't pass Edit profile's checks is left
 * out, so nothing stored is something the member couldn't have saved.
 */
async function profileFiller(tx: Database) {
  const fields = new Map(
    (await listProfileFields(tx)).flatMap((f) => (f.key ? [[f.key, f]] : [])),
  );
  const passes = (key: string, value: string) => {
    const field = fields.get(key);
    return !!value && !!field && checkAnswer(field, value) === null;
  };
  const upTo50 = (value: string) =>
    value && value.length <= 50 ? value : null;
  return {
    /** The fields only an import writes, so a later import refreshes them. */
    importOnly: new Set(
      [...fields.values()].flatMap((f) =>
        f.whoEdits === "nobody" ? f.id : [],
      ),
    ),
    columns: (p: ExportPerson) => ({
      apoonlineId: p.apoonlineId || null,
      preferredFirstName: upTo50(p.preferredFirstName),
      middleName: upTo50(p.middleName),
      phone: passes("phone", p.phone) ? p.phone : null,
      birthdayMonth: p.birthday ? Number(p.birthday.slice(5, 7)) : null,
      birthdayDay: p.birthday ? Number(p.birthday.slice(8)) : null,
    }),
    answers: (memberId: string, p: ExportPerson) => {
      const values: Record<string, string> = {
        ...p.answers,
        "birth-year": p.birthday?.slice(0, 4) ?? "",
      };
      // Graduation class is one of the chapter's terms, by name.
      const graduation = fields
        .get("graduation-class")
        ?.options.find(
          (o) => o.toLowerCase() === values["graduation-class"].toLowerCase(),
        );
      values["graduation-class"] = graduation ?? "";
      return Object.entries(values).flatMap(([key, value]) =>
        passes(key, value)
          ? [{ memberId, fieldId: fields.get(key)!.id, value }]
          : [],
      );
    },
  };
}
