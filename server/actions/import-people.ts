import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  invitations,
  memberAccountTypes,
  members,
} from "../db/schema.ts";
import {
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  invitationExpiry,
  newInvitationToken,
} from "../invitations.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { termForToday } from "../terms.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "./define.ts";
import { randomUUID } from "node:crypto";

// Importing a spreadsheet of people into the invitation list. The browser
// reads the file and sends only the mapped cells; HQ never receives or keeps
// the file. Placeholder copy throughout, not yet worded by the designer.

/** The most people one import takes. */
export const MAX_IMPORT_ROWS = 1000;

export type ImportResult =
  "ready" | "no-email" | "bad-email" | "missing-name" | "duplicate";

const cell = z.string().max(1000);
const rowShape = { name: cell, email: cell };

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

/**
 * What would happen to each row. A problem is reported once, in this order:
 * missing name, bad email, duplicate. An address counts as taken by the first
 * row that could be imported with it, or by a member who already has it.
 */
async function checkRows(
  db: Database,
  rows: { name: string; email: string }[],
): Promise<ImportResult[]> {
  const addresses = [
    ...new Set(
      rows.map((r) => r.email.trim().toLowerCase()).filter(validEmail),
    ),
  ];
  const taken = new Set<string>();
  if (addresses.length > 0) {
    const found = await db
      .select({ address: sql<string>`lower(${members.email})` })
      .from(members)
      .where(inArray(sql`lower(${members.email})`, addresses));
    for (const f of found) taken.add(f.address);
  }
  return rows.map((row) => {
    if (!splitName(row.name)) return "missing-name";
    const address = row.email.trim().toLowerCase();
    if (!address) return "no-email";
    if (!validEmail(address)) return "bad-email";
    if (taken.has(address)) return "duplicate";
    taken.add(address);
    return "ready";
  });
}

const importable = (result: ImportResult) =>
  result === "ready" || result === "no-email";

/** What an import would do, for the preview: nothing is saved. */
export const previewPeopleImport = defineRead({
  input: z.object({
    rows: z.array(z.object(rowShape)).min(1).max(MAX_IMPORT_ROWS),
  }),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ db, input }) => {
    const results = await checkRows(db, input.rows);
    const noEmail = results.filter((r) => r === "no-email").length;
    const ready = results.filter(importable).length;
    return {
      rows: results.map((result) => ({ result })),
      ready,
      noEmail,
      wontImport: results.length - ready,
    };
  },
});

/**
 * Makes a member and an invitation for every row that can be imported and
 * queues their emails in batches. A person without an email gets a record and
 * an invitation whose link nobody has, so nothing is sent until an officer
 * adds their email.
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
    accountTypeId: z.uuid("Choose their account type."),
  }),
  permission: "invite-and-import-members",
  feature: "invitations",
  run: async ({ tx, actor, input }) => {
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
    const rows = input.rows.filter((r) => !madeBefore.has(r.id));
    const results = await checkRows(tx, rows);
    const people = rows.flatMap((row, i) =>
      importable(results[i]) ? [{ ...row, ...splitName(row.name)! }] : [],
    );
    const withEmail = people.filter((p) => p.email.trim());
    const skipped = rows.length - people.length;
    if (people.length === 0) {
      return { imported: 0, withoutEmail: 0, skipped };
    }

    const term = await termForToday(tx);
    if (!term) {
      throw new InvalidInput(
        "accountTypeId",
        "Set up this term before adding members.",
      );
    }
    const [type] = await tx
      .select({ id: accountTypes.id })
      .from(accountTypes)
      .where(
        and(
          eq(accountTypes.id, input.accountTypeId),
          isNull(accountTypes.deletedAt),
        ),
      );
    if (!type) throw new NotFound("That status");

    await tx.insert(members).values(
      people.map((p) => ({
        id: p.id,
        firstName: p.firstName,
        lastName: p.lastName,
        email: p.email.trim() || null,
      })),
    );
    await tx.insert(memberAccountTypes).values(
      people.map((p) => ({
        memberId: p.id,
        termId: term.id,
        accountTypeId: type.id,
      })),
    );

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
      .filter((l) => l.person.email.trim())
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
    return {
      imported: people.length,
      withoutEmail: people.length - withEmail.length,
      skipped,
    };
  },
  audit: (input, result) =>
    result.imported === 0
      ? null
      : {
          summary: "Imported people from a spreadsheet",
          recordType: "import",
          recordId: input.id,
          recordName: `${result.imported} ${result.imported === 1 ? "person" : "people"}`,
        },
});
