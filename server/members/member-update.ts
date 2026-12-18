import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { accounts, invitations, members } from "../db/schema.ts";
import { getPendingEmailChange } from "../email-change.ts";
import { fromCsvCell } from "../csv.ts";
import { isOn } from "../features/check.ts";
import { can, type Access } from "../permissions/check.ts";
import { listProfileFields, type ProfileField } from "../profile-fields.ts";
import { checkAnswer } from "../actions/members.ts";
import { HQ_ID, headingKey, readCell } from "./member-list.ts";
import { memberName, shownFirstName } from "./name.ts";
import {
  NAME_COLUMN,
  rawValue,
  shownRaw,
  type Column,
  type OfficerTable,
  type TableMember,
} from "./table-view.ts";

// Reading an edited copy of HQ's member list back: which member each row is
// (by its HQ ID, never by name), what in it differs from what HQ has, and
// what HQ won't use. Nothing here saves anything; the update action applies
// what this finds, in one transaction.

/** What changing one detail sets off. */
export type Sets = "invitation" | "new-invitation" | "sign-in-link" | null;

export type Detail = {
  /** The officer table's column id. */
  column: string;
  label: string;
  /** As the table shows it; null when there was none. */
  was: string | null;
  now: string | null;
  sets: Sets;
  /** For "sign-in-link": the address they sign in with now. */
  signsInWith?: string;
  /** The member's shown first name, for the flag's words. */
  firstName?: string;
};

export type MemberChange = {
  memberId: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  details: Detail[];
  /** The values to save, by column id, as the table stores them. */
  values: Record<string, string>;
};

export type SkippedRow = {
  /** The row's place among the file's rows, so its problems show together. */
  row: number;
  name: string;
  label: string;
  reason: string;
};
export type LeftOut = { column: string; reason: string };

export type UpdatePlan = {
  changes: MemberChange[];
  skipped: SkippedRow[];
  leftOut: LeftOut[];
  /** Rows that match what HQ has. */
  unchanged: number;
};

const NO_HQ_ID =
  "This file has no HQ ID column. Download the member list and change that file.";

const hasHqId = (columns: string[]) =>
  columns.map(headingKey).includes(headingKey(HQ_ID));

const fileFields = {
  columns: z.array(z.string().max(200)).min(1).max(200),
  rows: z.array(z.array(z.string().max(2000)).max(200)).max(5000),
};
const noHqIdError = { path: ["file"], message: NO_HQ_ID };

/**
 * The file as the browser read it: its headings, then a list of cells per
 * row. A file without an HQ ID column is refused as the file's error.
 */
export const memberFile = z
  .object(fileFields)
  .refine((file) => hasHqId(file.columns), noHqIdError);

/** The file again, with the id the page made for this update. */
export const memberFileUpdate = z
  .object({ id: z.uuid(), ...fileFields })
  .refine((file) => hasHqId(file.columns), noHqIdError);
const HQ_KEEPS = "HQ keeps these itself.";
const UNKNOWN_COLUMN = "Not one of HQ's columns.";
const FAMILY_TREE_HEADINGS = new Set(["family", "bigs", "littles"]);

/**
 * Why a column the importer may not change is left out. Placeholder copy for
 * a field only an import fills, not yet worded by the designer.
 */
function leftOutReason(column: Column, field: ProfileField | undefined) {
  switch (column.id) {
    case "name":
    case "full-first-name":
      return "Names are changed on each member's profile.";
    case "pnm-class":
      return "It comes from when each member joined, so it isn't changed here.";
    case "position":
      return "Positions aren't member details. Change them in Groups and positions.";
    case "last-signed-in":
    case "two-step":
    case "email-bounces":
      return HQ_KEEPS;
    case "status":
      return "Needs Change a member's status.";
  }
  return field?.whoEdits === "nobody" ? HQ_KEEPS : UNKNOWN_COLUMN;
}

const validEmail = (address: string) =>
  address.length <= 254 && z.email().safeParse(address).success;

const uuid = (text: string) => z.uuid().safeParse(text).success;

type Known = {
  id: string;
  name: string;
  firstName: string;
  removed: boolean;
  accountId: string | null;
  accountEmail: string | null;
  email: string | null;
};

/** Everyone the file's HQ IDs name, removed members included. */
async function knownMembers(db: Database, ids: string[]) {
  if (ids.length === 0) return new Map<string, Known>();
  const rows = await db
    .select({
      id: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      removedAt: members.removedAt,
      accountId: members.accountId,
      accountEmail: accounts.email,
      email: members.email,
    })
    .from(members)
    .leftJoin(accounts, eq(accounts.id, members.accountId))
    .where(inArray(members.id, ids));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        name: memberName(r),
        firstName: shownFirstName(r),
        removed: !!r.removedAt,
        accountId: r.accountId,
        accountEmail: r.accountEmail,
        email: r.email,
      },
    ]),
  );
}

/** Who already uses each of these addresses, by address in lower case. */
async function addressOwners(db: Database, addresses: string[]) {
  const owners = new Map<string, { id: string; name: string }>();
  if (addresses.length === 0) return owners;
  const rows = await db
    .select({
      id: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: sql<string | null>`lower(${members.email})`,
      accountEmail: sql<string | null>`lower(${accounts.email})`,
    })
    .from(members)
    .leftJoin(accounts, eq(accounts.id, members.accountId))
    .where(
      or(
        inArray(sql`lower(${members.email})`, addresses),
        inArray(sql`lower(${accounts.email})`, addresses),
      ),
    );
  for (const r of rows) {
    for (const address of [r.email, r.accountEmail]) {
      if (address && !owners.has(address)) {
        owners.set(address, { id: r.id, name: memberName(r) });
      }
    }
  }
  return owners;
}

/** Members whose invitation hasn't been accepted, with its id. */
async function openInvitations(db: Database, ids: string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ id: invitations.id, memberId: invitations.memberId })
    .from(invitations)
    .where(
      and(inArray(invitations.memberId, ids), isNull(invitations.acceptedAt)),
    );
  return new Map(rows.map((r) => [r.memberId, r.id]));
}

type Problem = { label: string; reason: string };

/** Why HQ won't use a row: one problem, or one for each bad cell. */
class Skip extends Error {
  readonly problems: Problem[];
  constructor(label: string | Problem[], reason = "") {
    super(reason);
    this.problems = typeof label === "string" ? [{ label, reason }] : label;
  }
}

/**
 * Every change the file makes, row by row, and what HQ won't use, for the
 * officer whose `table` (the officer table as they see it) and `access` these
 * are. Each row is all or nothing: one HQ can't use is skipped whole.
 */
export async function planMemberUpdate(
  db: Database,
  access: Access,
  table: OfficerTable,
  file: { columns: string[]; rows: string[][] },
): Promise<UpdatePlan> {
  const headings = file.columns.map(headingKey);
  const idAt = headings.indexOf(headingKey(HQ_ID));
  const nameAt = headings.indexOf(headingKey(NAME_COLUMN.label));

  const fields = new Map((await listProfileFields(db)).map((f) => [f.id, f]));
  const byHeading = new Map(
    [NAME_COLUMN, ...table.columns].map((c) => [headingKey(c.label), c]),
  );
  // The columns the file changes, at their place in its rows.
  const used: { at: number; column: Column }[] = [];
  const leftOut: LeftOut[] = [];
  const seen = new Set<string>();
  file.columns.forEach((heading, at) => {
    if (at === idAt || !headings[at] || seen.has(headings[at])) return;
    seen.add(headings[at]);
    const column = byHeading.get(headings[at]);
    // Who may change an email depends on the member, so each row decides.
    // Positions belong to Groups and positions, not to members' details.
    if (
      column?.id === "email" ||
      (column?.editable && column.id !== "position")
    ) {
      used.push({ at, column });
      return;
    }
    const reason = FAMILY_TREE_HEADINGS.has(headings[at])
      ? "Changed on the family tree."
      : column
        ? leftOutReason(column, fields.get(column.fieldId ?? ""))
        : UNKNOWN_COLUMN;
    leftOut.push({
      column: column?.label ?? heading.replace(/^\uFEFF/, "").trim(),
      reason,
    });
  });

  const idOf = (row: string[]) => (row[idAt] ?? "").trim().toLowerCase();
  const times = new Map<string, number>();
  for (const row of file.rows) {
    const id = idOf(row);
    if (id) times.set(id, (times.get(id) ?? 0) + 1);
  }
  const ids = [...times.keys()].filter(uuid);
  const emailAt = used.find((u) => u.column.id === "email")?.at;
  const newAddresses = [
    ...new Set(
      file.rows
        .map((r) =>
          emailAt === undefined ? "" : fromCsvCell(r[emailAt] ?? ""),
        )
        .map((a) => a.trim().toLowerCase())
        .filter(validEmail),
    ),
  ];
  const [known, owners, invited, resetOn] = await Promise.all([
    knownMembers(db, ids),
    addressOwners(db, newAddresses),
    openInvitations(db, ids),
    isOn(db, "force-password-reset", access),
  ]);
  const onTable = new Map(table.members.map((m) => [m.id, m]));
  const sendsLinks = resetOn && can(access, "force-a-password-reset");
  const corrects = can(access, "edit-member-details");
  // An address a row gives a member counts as theirs for the rows after it.
  const claimed = new Map<string, { id: string; name: string }>();

  async function emailDetail(
    member: TableMember,
    who: Known,
    cell: string,
  ): Promise<Detail | null> {
    const address = cell.trim();
    // A blank cell never takes an email away: a member needs one to sign in.
    if (!address) return null;
    const lower = address.toLowerCase();
    const was = member.values.email;
    if (lower === was?.toLowerCase()) return null;
    if (!validEmail(address)) {
      throw new Skip("Bad email", `“${address}” isn't an email address.`);
    }
    const signsIn = !!who.accountId;
    if (signsIn) {
      const pending = await getPendingEmailChange(db, member.id);
      // Already waiting for them to open the link to this address.
      if (pending?.email.toLowerCase() === lower) return null;
    }
    // Placeholder copy for the member's own address and for Edit member
    // details, not yet worded by the designer.
    if (signsIn && member.id === access.memberId) {
      throw new Skip(
        "Can't change",
        "Change your own sign-in email in Settings.",
      );
    }
    if (signsIn && !sendsLinks) {
      throw new Skip(
        "Can't change",
        `Changing ${who.firstName}'s sign-in email needs Force a password reset.`,
      );
    }
    if (!signsIn && !corrects) {
      throw new Skip(
        "Can't change",
        `Changing ${who.firstName}'s email needs Edit member details.`,
      );
    }
    const owner = claimed.get(lower) ?? owners.get(lower);
    if (owner && owner.id !== member.id) {
      throw new Skip(
        "Email in use",
        `${owner.name} already uses this address.`,
      );
    }
    return {
      column: "email",
      label: "Email",
      was: was || null,
      now: address,
      sets: signsIn
        ? "sign-in-link"
        : invited.has(member.id)
          ? was
            ? "new-invitation"
            : "invitation"
          : null,
      ...(signsIn && {
        signsInWith: who.accountEmail ?? was ?? "",
        firstName: who.firstName,
      }),
    };
  }

  const plan: UpdatePlan = {
    changes: [],
    skipped: [],
    leftOut,
    unchanged: 0,
  };
  /**
   * What one cell changes and the value to save, or null for nothing; throws
   * when HQ can't use it.
   */
  async function cellChange(
    member: TableMember,
    who: Known,
    column: Column,
    cell: string,
  ): Promise<{ detail: Detail; value: string } | null> {
    if (column.id === "email") {
      const detail = await emailDetail(member, who, cell);
      return detail && { detail, value: detail.now! };
    }
    const read = readCell(column, cell);
    if ("problem" in read) throw new Skip(read.label, read.problem);
    // Every member has a status, so a blank one changes nothing.
    if (column.id === "status" && !read.value) return null;
    const before = rawValue(member, column.id);
    if (read.value === before) return null;
    const field = fields.get(column.fieldId ?? "");
    const problem = field && read.value && checkAnswer(field, read.value);
    // A spreadsheet can cut a number short, so a phone needs 7 digits too.
    if (
      field?.key === "phone" &&
      read.value &&
      (problem || read.value.replace(/\D/g, "").length < 7)
    ) {
      throw new Skip("Bad phone", `“${read.value}” isn't a phone number.`);
    }
    // Placeholder label, not yet worded by the designer: the other answers
    // HQ checks (pronouns, birth year) have none of their own.
    if (problem) throw new Skip("Bad value", `${column.label}: ${problem}`);
    return {
      detail: {
        column: column.id,
        label: column.label,
        was: shownRaw(column, before) || null,
        now: shownRaw(column, read.value) || null,
        sets: null,
      },
      value: read.value,
    };
  }

  for (const [n, row] of file.rows.entries()) {
    const id = idOf(row);
    const who = known.get(id);
    const member = onTable.get(id);
    const shownName =
      (nameAt >= 0 ? row[nameAt]?.trim() : "") || who?.name || "—";
    try {
      if (!id) throw new Skip("No HQ ID", "This row's HQ ID is empty.");
      const count = times.get(id)!;
      if (count > 1) {
        throw new Skip(
          "Duplicate",
          count === 2
            ? "This HQ ID is on 2 rows. Neither is used."
            : `This HQ ID is on ${count} rows. None of them is used.`,
        );
      }
      if (!who) {
        throw new Skip(
          "Unknown HQ ID",
          `No member has HQ ID ${row[idAt]!.trim()}.`,
        );
      }
      if (who.removed || !member) {
        throw new Skip(
          "Removed",
          `${who.name} was removed from the chapter. Restore them first.`,
        );
      }
      const details: Detail[] = [];
      const values: Record<string, string> = {};
      // Every bad cell is listed, and one is enough to skip the row.
      const problems: Problem[] = [];
      for (const { at, column } of used) {
        try {
          const change = await cellChange(
            member,
            who,
            column,
            fromCsvCell(row[at] ?? ""),
          );
          if (!change) continue;
          details.push(change.detail);
          values[column.id] = change.value;
        } catch (error) {
          if (!(error instanceof Skip)) throw error;
          problems.push(...error.problems);
        }
      }
      if (problems.length > 0) throw new Skip(problems);
      if (details.length === 0) {
        plan.unchanged++;
        continue;
      }
      if (values.email) {
        claimed.set(values.email.toLowerCase(), {
          id: member.id,
          name: who.name,
        });
      }
      plan.changes.push({
        memberId: member.id,
        name: member.name,
        initials: member.initials,
        photoUrl: member.photoUrl,
        details,
        values,
      });
    } catch (error) {
      if (!(error instanceof Skip)) throw error;
      for (const problem of error.problems) {
        plan.skipped.push({
          row: n,
          name: shownName,
          ...problem,
        });
      }
    }
  }
  return plan;
}
