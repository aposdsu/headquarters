import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  invitations,
  memberAccountTypes,
  members,
  profileAnswers,
  terms as chapterTerms,
} from "../db/schema.ts";
import { followAccountTypes } from "../dues-tasks.ts";
import { isOn } from "../features/check.ts";
import { requestOf, sentSomethingElse } from "../first-try.ts";
import {
  bookHeldInvitations,
  heldUntil,
  importSendTime,
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  invitationExpiry,
  newInvitationToken,
} from "../invitations.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import {
  exportDate,
  NEVER_IMPORTED,
  readExportRow,
  type ExportPerson,
} from "../members/apoonline-export.ts";
import { deletedApoonlineId } from "../members/apoonline-id.ts";
import { lockMembers } from "../members/lock.ts";
import { loadAccess } from "../permissions/check.ts";
import { listProfileFields } from "../profile-fields.ts";
import { carryStatusChanges } from "../term-start.ts";
import { termForToday } from "../terms.ts";
import {
  defineAction,
  defineRead,
  InvalidInput,
  NotFound,
  type Actor,
  lockLastAdminCheck,
} from "./define.ts";
import { checkAnswer } from "./members.ts";
import { formatPhone } from "../../lib/phone.ts";
import { randomUUID } from "node:crypto";

// Importing a spreadsheet of people into the invitation list. The browser
// reads the file and sends only the mapped cells; HQ never receives or keeps
// the file. An APOonline member export comes through here too: its rows carry
// the export's cells, fill the built-in profile fields, take the account type
// the officer matched to their Account Type, and find the members a previous
// import made by their APOonline ID.

/** The most people one import takes. */
export const MAX_IMPORT_ROWS = 1000;

export type ImportResult =
  | "ready"
  | "no-email"
  | "bad-email"
  | "missing-name"
  | "duplicate"
  // An APOonline row whose Account Type isn't brought across, or whose member
  // was removed from the chapter.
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
 * an Account Type that isn't brought across, a member removed from the chapter,
 * a member already in HQ, missing name, bad email, duplicate. An address or
 * APOonline ID counts as taken by the first row that could be imported with
 * it, or by a member who already has it. `madeBefore` are the members an earlier
 * try of this file made, whose rows aren't among these: another row with the
 * same ID is still a duplicate of theirs.
 */
async function checkRows(
  db: Database,
  people: Person[],
  kinds: Kinds | undefined,
  madeBefore: MadeBefore,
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
  const seen = new Set([...madeBefore.values()].flatMap((id) => id ?? []));
  return people.map((person) => {
    const id = person.apoonline?.apoonlineId;
    if (person.apoonline) {
      const kind = person.apoonline.kind;
      if (kind === NEVER_IMPORTED || !kinds?.[kind]) return "not-imported";
      const member = id ? known.get(id) : undefined;
      if (member) {
        // Importing never undoes a removal or refills a deleted account.
        if (member.removed) return "not-imported";
        if (seen.has(id!)) return "duplicate";
        seen.add(id!);
        return "existing";
      }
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
  if (ids.length === 0) {
    return new Map<string, { id: string; removed: boolean }>();
  }
  // A deleted account keeps only a mark of its ID.
  const deletedIds = new Map(ids.map((id) => [deletedApoonlineId(id), id]));
  const found = await db
    .select({
      id: members.id,
      apoonlineId: members.apoonlineId,
      removedAt: members.removedAt,
    })
    .from(members)
    .where(inArray(members.apoonlineId, [...ids, ...deletedIds.keys()]));
  return new Map(
    found.map((f) => [
      deletedIds.get(f.apoonlineId!) ?? f.apoonlineId!,
      { id: f.id, removed: f.removedAt !== null },
    ]),
  );
}

const nameKey = (first: string, last: string) =>
  `${first} ${last}`.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");

type SameName = "in-hq" | "deleted" | "in-file";

/** Whether HQ itself has the name, so the officer has to have seen it. */
const isInHq = (same: SameName | null) =>
  same === "in-hq" || same === "deleted";

const SAME_NAME: Record<SameName, string> = {
  "in-hq":
    "Same name as someone who already has a profile. Check they aren't the same person.",
  deleted:
    "Same name as someone whose account was deleted. Check they aren't the same person.",
  "in-file": "Same name as another row. Check they aren't the same person.",
};

/**
 * For each row that would make a member, whether someone else has the same
 * name, in HQ, in the file, or on an account that was deleted, whose APOonline
 * mark stops matching if HQ's secret changes. Nothing but their name shows that a second
 * APOonline account, someone invited by hand, or a row without an email from a
 * file that was already imported is the same person. Two people can share a
 * name, so the officer decides.
 */
async function sameNames(
  db: Database,
  people: Person[],
  results: ImportResult[],
): Promise<(SameName | null)[]> {
  const found = await db
    .select({
      first: members.firstName,
      preferred: members.preferredFirstName,
      last: members.lastName,
      deletedAt: members.deletedAt,
    })
    .from(members)
    .where(or(isNull(members.removedAt), isNotNull(members.deletedAt)));
  const namesOf = (deleted: boolean) =>
    new Set(
      found
        .filter((m) => (m.deletedAt !== null) === deleted)
        .flatMap((m) => [
          nameKey(m.first, m.last),
          nameKey(m.preferred ?? m.first, m.last),
        ]),
    );
  const inHq = namesOf(false);
  const deleted = namesOf(true);
  const keys = people.map((p, i) =>
    p.name && importable(results[i])
      ? nameKey(p.name.firstName, p.name.lastName)
      : null,
  );
  const inFile = new Map<string, number>();
  for (const key of keys) {
    if (key) inFile.set(key, (inFile.get(key) ?? 0) + 1);
  }
  return keys.map((key) => {
    if (!key) return null;
    if (inHq.has(key)) return "in-hq";
    if (deleted.has(key)) return "deleted";
    return inFile.get(key)! > 1 ? "in-file" : null;
  });
}

/** Postgres's code for giving up on a lock after lock_timeout. */
const LOCK_NOT_AVAILABLE = "55P03";

/** How long an import waits its turn: less than the page waits for an answer. */
const IMPORT_WAIT_MS = 12_000;

/**
 * Waits for an import that's still saving, then keeps others waiting until
 * this transaction ends. Without it, the same file chosen again could be
 * checked before the first import's people can be seen. It gives up before the
 * page stops waiting for an answer, at 15 seconds. An import that saves also
 * takes the lock on who can change permissions, within the same time.
 */
async function takeImportTurn(tx: Database, saves = false) {
  const until = now().getTime() + IMPORT_WAIT_MS;
  const waitAtMost = (ms: number) =>
    tx.execute(sql`select set_config('lock_timeout', ${`${ms}ms`}, true)`);
  const left = () => Math.max(until - now().getTime(), 1);
  try {
    await waitAtMost(left());
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('people-import'))`,
    );
    if (saves) {
      await waitAtMost(left());
      await lockLastAdminCheck(tx);
    }
    // For the rows the rest of its work locks.
    await waitAtMost(IMPORT_WAIT_MS);
  } catch (error) {
    const { cause } = error as { cause?: { code?: string } };
    if (cause?.code !== LOCK_NOT_AVAILABLE) throw error;
    throw new InvalidInput(
      "saving",
      "An import is still saving. Try again in a minute.",
    );
  }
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

/** Members an earlier try of the same file made, by row id, with their APOonline ID. */
type MadeBefore = Map<string, string | null>;

async function membersMade(
  db: Database,
  rows: { id?: string }[],
): Promise<MadeBefore> {
  const ids = rows.flatMap((r) => r.id ?? []);
  if (ids.length === 0) return new Map();
  const made = await db
    .select({ id: members.id, apoonlineId: members.apoonlineId })
    .from(members)
    .where(inArray(members.id, ids));
  return new Map(made.map((m) => [m.id, m.apoonlineId]));
}

/**
 * When invitations from an import or an update would go out, for a page to read
 * again after the chapter's time zone may have changed.
 */
export const readInvitationsFrom = defineRead({
  input: z.object({}),
  // Both flows ask, each with its own permission, and it names nobody.
  permission: "any-member",
  feature: "invitations",
  run: ({ db }) => heldUntil(db),
});

/** What an import would do, for the preview: nothing is saved. */
export const previewPeopleImport = defineRead({
  input: z.object({
    rows: z
      .array(z.object({ id: z.uuid().optional(), ...rowShape }))
      .min(1)
      .max(MAX_IMPORT_ROWS),
    kinds: kindsShape.optional(),
  }),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ db, actor, input }) => {
    await checkApoonlineSwitch(db, actor, input.rows);
    await db.transaction((tx) => takeImportTurn(tx));
    const people = input.rows.map(readRow);
    // Whoever an earlier try of this same file made is in HQ, whatever the
    // officer has changed since. The answer to that try may never have come.
    const madeBefore = await membersMade(db, input.rows);
    const isMade = input.rows.map((r) => !!r.id && madeBefore.has(r.id));
    const checked = await checkRows(
      db,
      people.filter((_, i) => !isMade[i]),
      input.kinds,
      madeBefore,
    );
    const results = isMade.map((made): ImportResult =>
      made ? "existing" : checked.shift()!,
    );
    const reader = people.some((p) => p.apoonline)
      ? await exportReader(db)
      : null;
    const shared = await sameNames(db, people, results);
    const noEmail = results.filter((r) => r === "no-email").length;
    const ready = results.filter(importable).length;
    const existing = results.filter((r) => r === "existing").length;
    return {
      rows: results.map((result, i) => {
        const row = people[i].apoonline;
        // What of the row HQ can't keep, for a row it imports or updates.
        const dropped =
          reader &&
          row &&
          !isMade[i] &&
          (importable(result) || result === "existing")
            ? reader.read(row).dropped
            : [];
        const sameName = shared[i];
        return {
          result,
          // The officer has to act on these; the other warnings need nothing.
          toCheck: sameName !== null,
          nameInHq: isInHq(sameName),
          warnings: [...(sameName ? [SAME_NAME[sameName]] : []), ...dropped],
        };
      }),
      ready,
      noEmail,
      // Of these, the ones an earlier try of this file made: importing again
      // does nothing to them.
      existing,
      fromFirstTry: madeBefore.size,
      wontImport: results.length - ready - existing,
      invitationsFrom: await heldUntil(db),
    };
  },
});

const IMPORT = "invitations.import";

type ImportInput = {
  rows: (Row & { id: string })[];
  accountTypeId?: string;
  kinds?: Kinds;
};

/**
 * What a try at a file sent, for telling whether a later one differs. A new
 * preview gives the import a new id, so it goes by the first row's, which stays
 * while the officer has the file. What the preview showed isn't part of it.
 */
const sentIn = ({ rows, accountTypeId, kinds }: ImportInput) => ({
  id: rows[0].id,
  accountTypeId,
  kinds,
  rows: rows.map(({ id, name, email, apoonline }) => ({
    id,
    name,
    email,
    apoonline,
  })),
});

/**
 * How many of the people an earlier try made this one asks something else for:
 * another account type, not to import them, or other details. The first try is
 * what's kept.
 */
async function askedDifferently(
  tx: Database,
  { rows, accountTypeId, kinds }: ImportInput,
): Promise<number> {
  const ids = rows.map((r) => r.id);
  const term = await termForToday(tx);
  const made = new Map(
    (await tx.select().from(members).where(inArray(members.id, ids))).map(
      (m) => [m.id, m],
    ),
  );
  const types = new Map(
    term
      ? (
          await tx
            .select({
              memberId: memberAccountTypes.memberId,
              accountTypeId: memberAccountTypes.accountTypeId,
            })
            .from(memberAccountTypes)
            .where(
              and(
                eq(memberAccountTypes.termId, term.id),
                inArray(memberAccountTypes.memberId, ids),
              ),
            )
        ).map((t) => [t.memberId, t.accountTypeId])
      : [],
  );
  const answersOf = Map.groupBy(
    await tx
      .select({
        memberId: profileAnswers.memberId,
        fieldId: profileAnswers.fieldId,
        value: profileAnswers.value,
      })
      .from(profileAnswers)
      .where(inArray(profileAnswers.memberId, ids)),
    (a) => a.memberId,
  );
  const reader = await exportReader(tx);
  const inOrder = (answers: { fieldId: string; value: string | null }[]) =>
    JSON.stringify(answers.map((a) => [a.fieldId, a.value]).toSorted());
  return rows.filter((row) => {
    const member = made.get(row.id);
    if (!member) return false;
    const person = readRow(row);
    const type = person.apoonline
      ? kinds?.[person.apoonline.kind]
      : accountTypeId;
    const read = person.apoonline && reader.read(person.apoonline);
    const asked = {
      firstName: person.name?.firstName,
      lastName: person.name?.lastName,
      email: person.email || null,
      ...read?.columns,
    };
    return (
      type !== types.get(row.id) ||
      Object.entries(asked).some(
        ([key, value]) => value !== member[key as keyof typeof member],
      ) ||
      (read && inOrder(read.answers) !== inOrder(answersOf.get(row.id) ?? []))
    );
  }).length;
}

/**
 * Makes a member and an invitation for every row that can be imported and
 * queues their emails in batches. A person without an email gets a record and
 * an invitation whose link nobody has, so nothing is sent until an officer
 * adds their email. An APOonline row for a member already in HQ fills in only
 * what they don't have yet, and refreshes the APOonline dates. Nothing is
 * saved when HQ changed in a way the preview didn't show the officer.
 */
export const importPeople = defineAction({
  name: IMPORT,
  input: z.object({
    // Made once per import by the page, so a double submit imports once.
    id: z.uuid(),
    // Each row's id is made when the page reads the file, so a retry sends the
    // same ids and finds the people already made.
    rows: z
      .array(
        z.object({
          id: z.uuid(),
          ...rowShape,
          // What the preview showed the officer for this row.
          wouldImport: z.boolean().optional(),
          nameInHq: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(MAX_IMPORT_ROWS),
    // The account type for plain rows.
    accountTypeId: z.uuid("Choose a status.").optional(),
    kinds: kindsShape.optional(),
  }),
  permission: "invite-and-import-members",
  feature: "invitations",
  permissionGiversCheck: "import",
  takeTurn: (tx) => takeImportTurn(tx, true),
  once: sentIn,
  run: async ({ tx, actor, input }) => {
    await checkApoonlineSwitch(tx, actor, input.rows);
    const madeBefore = await membersMade(tx, input.rows);
    // Compared only when this try differs: a member can have changed their own
    // details since.
    const request = requestOf(IMPORT, sentIn(input))!;
    const asked =
      madeBefore.size > 0 &&
      (await sentSomethingElse(tx, IMPORT, actor.memberId, request))
        ? await askedDifferently(tx, input)
        : 0;
    const kept: { keptAsMade?: number } =
      asked > 0 ? { keptAsMade: asked } : {};
    const sent = input.rows.filter((r) => !madeBefore.has(r.id));
    const rows = sent.map((r) => ({ id: r.id, ...readRow(r) }));
    const results = await checkRows(tx, rows, input.kinds, madeBefore);
    // HQ may have changed since the preview: an earlier import finished late,
    // or another officer added someone or freed an email address. The officer
    // looks again before anyone is added or left out unnoticed.
    const shared = await sameNames(tx, rows, results);
    const changed = sent.some((r, i) =>
      importable(results[i])
        ? r.wouldImport === false || (isInHq(shared[i]) && !r.nameInHq)
        : results[i] !== "existing" && r.wouldImport,
    );
    if (changed) {
      throw new InvalidInput(
        "changed",
        "The members changed since the preview. Nothing was imported.",
      );
    }
    const people = rows.flatMap((row, i) =>
      importable(results[i]) ? [{ ...row, ...row.name! }] : [],
    );
    const known = await apoonlineMembers(tx, rows);
    const matched = rows.flatMap((row, i) =>
      results[i] === "existing"
        ? [
            {
              ...row.apoonline!,
              memberId: known.get(row.apoonline!.apoonlineId)!.id,
            },
          ]
        : [],
    );
    const withEmail = people.filter((p) => p.email);
    // Only an APOonline import can find members already in HQ.
    const updated = (n: number): { updated?: number } =>
      input.rows.some((r) => r.apoonline) ? { updated: n } : {};
    const skipped = rows.length - people.length - matched.length;
    const { sentAt, invitationsOn } = await importSendTime(tx);
    if (people.length === 0 && matched.length === 0) {
      return {
        imported: 0,
        withoutEmail: 0,
        skipped,
        madeBefore: madeBefore.size,
        ...kept,
        ...updated(0),
        invitationsOn,
      };
    }

    const term = await termForToday(tx);
    if (!term) {
      throw new InvalidInput(
        "accountTypeId",
        "Add a term first, in Settings › Terms.",
      );
    }
    const typeOf = (p: { apoonline: ExportPerson | null }) => {
      const id = p.apoonline
        ? input.kinds?.[p.apoonline.kind]
        : input.accountTypeId;
      if (!id) {
        throw new InvalidInput("accountTypeId", "Choose a status.");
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

    const reader = await exportReader(tx);
    if (people.length > 0) {
      await tx.insert(members).values(
        people.map((p) => ({
          id: p.id,
          firstName: p.firstName,
          lastName: p.lastName,
          email: p.email || null,
          ...(p.apoonline ? reader.read(p.apoonline).columns : {}),
        })),
      );
      await tx.insert(memberAccountTypes).values(
        people.map((p) => ({
          memberId: p.id,
          termId: term.id,
          accountTypeId: typeOf(p),
        })),
      );
      await carryStatusChanges(
        tx,
        term.id,
        people.map((p) => ({ memberId: p.id, from: undefined, to: typeOf(p) })),
      );
      const answers = people.flatMap((p) =>
        p.apoonline
          ? reader
              .read(p.apoonline)
              .answers.map((a) => ({ memberId: p.id, ...a }))
          : [],
      );
      if (answers.length > 0) await tx.insert(profileAnswers).values(answers);
    }

    if (matched.length > 0) {
      await lockMembers(
        tx,
        matched.map((m) => m.memberId),
      );
      // One statement each, so a second import of a whole export stays quick.
      const read = matched.map((m) => ({ person: m, ...reader.read(m) }));
      const excluded = (column: { name: string }) =>
        sql`excluded.${sql.identifier(column.name)}`;
      // Only what the member doesn't have yet: HQ's own edits win.
      await tx
        .insert(members)
        .values(
          read.map((m) => ({
            id: m.person.memberId,
            firstName: m.person.firstName,
            lastName: m.person.lastName,
            ...m.columns,
          })),
        )
        .onConflictDoUpdate({
          target: members.id,
          set: Object.fromEntries(
            Object.keys(read[0].columns).map((key) => {
              const column = members[key as keyof (typeof read)[0]["columns"]];
              return [key, sql`coalesce(${column}, ${excluded(column)})`];
            }),
          ),
        });
      const given = await tx
        .insert(memberAccountTypes)
        .values(
          read.map((m) => ({
            memberId: m.person.memberId,
            termId: term.id,
            accountTypeId: typeOf({ apoonline: m.person }),
          })),
        )
        .onConflictDoNothing()
        .returning();
      await carryStatusChanges(
        tx,
        term.id,
        given.map((g) => ({
          memberId: g.memberId,
          from: undefined,
          to: g.accountTypeId,
        })),
      );
      const answers = read.flatMap((m) =>
        m.answers.map((a) => ({ memberId: m.person.memberId, ...a })),
      );
      if (answers.length > 0) {
        await tx
          .insert(profileAnswers)
          .values(answers)
          .onConflictDoUpdate({
            target: [profileAnswers.memberId, profileAnswers.fieldId],
            // A blank answer is filled; one the member gave is kept, except
            // the APOonline dates, which only an import writes.
            set: {
              value: sql`case when ${inArray(profileAnswers.fieldId, [...reader.importOnly])} then ${excluded(profileAnswers.value)} else coalesce(${profileAnswers.value}, ${excluded(profileAnswers.value)}) end`,
            },
          });
      }
    }

    await followAccountTypes(tx, [
      ...people.map((p) => p.id),
      ...matched.map((m) => m.memberId),
    ]);

    if (people.length > 0) {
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
      await bookHeldInvitations(tx);
    }
    return {
      imported: people.length,
      withoutEmail: people.length - withEmail.length,
      skipped,
      madeBefore: madeBefore.size,
      ...kept,
      ...updated(matched.length),
      invitationsOn,
    };
  },
  audit: (input, result) =>
    result.imported + (result.updated ?? 0) === 0
      ? null
      : {
          summary: "Imported people from a spreadsheet",
          recordType: "import",
          recordId: input.id,
          recordName: [
            `${result.imported} ${result.imported === 1 ? "person" : "people"}`,
            ...(result.updated ? [`${result.updated} already added`] : []),
          ].join(", "),
        },
});

/**
 * How an APOonline row fills a member's own columns and their built-in
 * profile fields. A value that wouldn't pass Edit profile's checks is left
 * out, so nothing stored is something the member couldn't have saved, and
 * it's named in `dropped` so the preview can say so.
 */
async function exportReader(db: Database) {
  const fields = new Map(
    (await listProfileFields(db, { imported: true })).flatMap((f) =>
      f.key ? [[f.key, f]] : [],
    ),
  );
  // Graduation class is one of the chapter's terms, by name, whatever its
  // case and spacing.
  const squash = (name: string) => name.toLowerCase().replace(/\s+/g, "");
  const terms = new Map(
    (fields.get("graduation-class")?.options ?? []).map((o) => [squash(o), o]),
  );
  const classes = new Map(
    (await db.select({ name: chapterTerms.name }).from(chapterTerms)).map(
      (t) => [squash(t.name), t.name],
    ),
  );
  const passes = (key: string, value: string | null) => {
    const field = fields.get(key);
    return !!value && !!field && checkAnswer(field, value) === null;
  };
  return {
    /** The fields only an import writes, so a later import refreshes them. */
    importOnly: new Set(
      [...fields.values()].flatMap((f) =>
        f.whoEdits === "nobody" ? f.id : [],
      ),
    ),
    read(p: ExportPerson) {
      const dropped: string[] = [];
      const keep = <T>(label: string, raw: string, value: T | null) => {
        if (raw && value === null) {
          dropped.push(
            `${label} “${raw}” can't be used, so it wasn't imported.`,
          );
        }
        return value;
      };
      const upTo50 = (value: string) =>
        value && value.length <= 50 ? value : null;
      const birthday = keep("Birthday", p.birthday, exportDate(p.birthday));
      // Kept either way: a class from before HQ's terms is still theirs.
      const term = classes.get(squash(p.pnmClass));
      if (p.pnmClass && !term) {
        dropped.push(
          `PNM class “${p.pnmClass}” isn't one of the chapter's terms. It's kept as written.`,
        );
      }
      const columns = {
        apoonlineId: p.apoonlineId || null,
        importedPnmClass: term ?? (p.pnmClass || null),
        preferredFirstName: keep(
          "Preferred first name",
          p.preferredFirstName,
          upTo50(p.preferredFirstName),
        ),
        middleName: keep("Middle name", p.middleName, upTo50(p.middleName)),
        phone: keep(
          "Contact phone",
          p.phone,
          passes("phone", p.phone) ? formatPhone(p.phone) : null,
        ),
        birthdayMonth: birthday ? Number(birthday.slice(5, 7)) : null,
        birthdayDay: birthday ? Number(birthday.slice(8)) : null,
      };
      const answers: { fieldId: string; value: string }[] = [];
      const year = birthday?.slice(0, 4) ?? null;
      if (passes("birth-year", year)) {
        answers.push({ fieldId: fields.get("birth-year")!.id, value: year! });
      }
      for (const [key, raw] of Object.entries(p.answers)) {
        const field = fields.get(key);
        if (!raw || !field) continue;
        if (key === "graduation-class" && !terms.has(squash(raw))) {
          dropped.push(
            `Graduation class “${raw}” isn't one of the chapter's terms, so it wasn't imported.`,
          );
          continue;
        }
        const value =
          field.kind === "date"
            ? exportDate(raw)
            : key === "graduation-class"
              ? terms.get(squash(raw))!
              : raw;
        if (keep(field.name, raw, passes(key, value) ? value : null)) {
          answers.push({ fieldId: field.id, value: value! });
        }
      }
      return { columns, answers, dropped };
    },
  };
}
