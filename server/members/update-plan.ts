import { and, eq, gt, inArray, isNull, like, sql } from "drizzle-orm";
import { formatPhone } from "../../lib/phone.ts";
import { checkAnswer } from "../actions/members.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { accounts, invitations, members, verifications } from "../db/schema.ts";
import { newEmailInput } from "../email-change.ts";
import { isOn } from "../features/check.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { givingStatuses, statusRefusal } from "../permissions/givers.ts";
import { listProfileFields, profileViewer } from "../profile-fields.ts";
import {
  cleanCell,
  ID_HEADING,
  OLD_ID_HEADING,
  readBirthday,
  readDate,
} from "./member-file.ts";
import { memberName, memberNameColumns, shownFirstName } from "./name.ts";
import { emailHeld, onlyGivers, permissionGivers } from "./sign-in-guard.ts";
import { loadOfficerTable } from "./table.ts";
import { shownValue, type Column, type TableMember } from "./table-view.ts";

// What importing HQ's member list back would change, worked out from what's
// stored now. The preview shows it and the update applies it, so the two can't
// disagree. Rows find their member by App ID alone, never by name. An empty
// cell leaves what HQ has: a file can add and correct, not erase.

export type SkipLabel =
  | "Unknown App ID"
  | "No App ID"
  | "Duplicate"
  | "Bad email"
  | "Bad status"
  | "Bad phone"
  | "Bad choice"
  | "Bad date"
  | "Email in use"
  | "Removed"
  | "Account deleted"
  | "Can't change"
  | "Bad value";

export type SkippedRow = {
  /** Which data row of the file, from 1. */
  row: number;
  name: string;
  label: SkipLabel;
  reason: string;
};

export type Detail = {
  column: string;
  was: string;
  now: string;
  effect?: "invitation" | "new-invitation";
  /** The invitation waits until an officer sends it. */
  held?: true;
  /** The address they sign in with, when this changes it. */
  signsInWith?: string;
};

/** One member's writes. */
export type Write = {
  memberId: string;
  columns: {
    phone?: string;
    pronouns?: string;
    birthdayMonth?: number;
    birthdayDay?: number;
    email?: string;
  };
  answers: { fieldId: string; value: string }[];
  accountTypeId?: string;
  /** A sign-in email to send a confirmation link to. */
  linkEmail?: string;
  /** The address a pending invitation may already have gone to. */
  oldEmail?: { email: string; bouncedAt: Date | null };
  /** The invitation to send, to a pending one or a new one. */
  /** The invitation to send or hold: new for no id, `held` while nobody has chosen to send it. */
  invite?: { invitationId: string | null; held: boolean };
};

export type Plan = {
  members: {
    memberId: string;
    name: string;
    /** The name they go by, for a line like "Mary signs in with". */
    firstName: string;
    initials: string;
    photoUrl: string | null;
    details: Detail[];
  }[];
  skipped: SkippedRow[];
  leftOut: { column: string; reason: string }[];
  /** Rows that already match what HQ has. */
  unchanged: number;
  writes: Write[];
};

const NAMES = "Names are changed on each member's profile.";
const FAMILY_TREE = "Changed on the family tree.";

/** Why a column is left out, by its table column or, without one, heading. */
const LEFT_OUT: Record<string, string> = {
  name: NAMES,
  "full-first-name": NAMES,
  "pnm-class":
    "It comes from when each member joined, so it isn't changed here.",
  position:
    "Positions aren't member details. Change them in Groups and positions.",
  status: "Changing a status needs the permission to change a member's status.",
  family: FAMILY_TREE,
  bigs: FAMILY_TREE,
  littles: FAMILY_TREE,
};

function leftOutReason(column: Column | undefined, heading: string): string {
  if (heading === "name") return NAMES;
  if (column) return LEFT_OUT[column.id] ?? "The app keeps these itself.";
  // A file can have the family tree's columns when the table here doesn't.
  return LEFT_OUT[heading] ?? "Not one of the app's columns.";
}

/** "A, B or C". */
const either = (words: string[]) =>
  words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;

/** What a cell would store and how it reads, or why it can't be used. */
type Read =
  { value: string; shown: string } | { label: SkipLabel; reason: string };

export class NoIdColumn extends Error {
  constructor() {
    super(
      `This file has no ${ID_HEADING} column. Download the member list and change that file.`,
    );
  }
}

const squash = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** The member as if one cell held this value, to show it as the table would. */
const asIf = (
  member: TableMember,
  column: Column,
  value: string,
): TableMember => ({
  ...member,
  values: { ...member.values, [column.id]: value },
});

export async function planMemberUpdate(
  db: Database,
  actorId: string,
  headings: readonly string[],
  rows: readonly string[][],
): Promise<Plan> {
  const headed = (name: string) =>
    headings.findIndex((h) => squash(h) === squash(name));
  const idAt =
    headed(ID_HEADING) < 0 ? headed(OLD_ID_HEADING) : headed(ID_HEADING);
  if (idAt < 0) throw new NoIdColumn();

  const access = await loadAccess(db, actorId);
  const viewer = await profileViewer(db, access);
  const table = await loadOfficerTable(db, access, viewer);
  const fields = new Map((await listProfileFields(db)).map((f) => [f.id, f]));
  const resets =
    can(access, "force-a-password-reset") &&
    (await isOn(db, "force-password-reset", access));
  const corrects = can(access, "edit-member-details");

  // Which column of the file goes where.
  const byLabel = new Map(table.columns.map((c) => [squash(c.label), c]));
  const used: { at: number; column: Column }[] = [];
  const leftOut: Plan["leftOut"] = [];
  headings.forEach((heading, at) => {
    if (at === idAt) return;
    const column = byLabel.get(squash(heading));
    if (
      // Email is always read: who may change whose is decided row by row, so
      // a refusal is reported with the member's name.
      (column?.editable || column?.id === "email") &&
      column.id !== "position" &&
      column.type !== "names" &&
      !used.some((u) => u.column.id === column.id)
    ) {
      used.push({ at, column });
    } else {
      leftOut.push({
        column: heading.trim(),
        reason: leftOutReason(column, squash(heading)),
      });
    }
  });

  const idOf = (row: readonly string[]) =>
    cleanCell(row[idAt] ?? "").toLowerCase();
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(idOf(row), (counts.get(idOf(row)) ?? 0) + 1);
  }

  const records = await db
    .select({
      ...memberNameColumns,
      id: members.id,
      email: members.email,
      bouncedAt: members.emailBouncedAt,
      accountId: members.accountId,
      removedAt: members.removedAt,
      deletedAt: members.deletedAt,
    })
    .from(members);
  const accountRows = await db
    .select({
      id: accounts.id,
      email: accounts.email,
      twoStepResetAt: accounts.twoStepResetAt,
    })
    .from(accounts);
  // The sign-in email changes still waiting on their link.
  const pendingChanges = await db
    .select({
      identifier: verifications.identifier,
      value: verifications.value,
    })
    .from(verifications)
    .where(
      and(
        like(verifications.identifier, "email-change:%"),
        gt(verifications.expiresAt, now()),
      ),
    );
  const openInvitations = await db
    .select({
      id: invitations.id,
      memberId: invitations.memberId,
      held: sql<boolean>`${invitations.notSentReason} = 'held'`,
    })
    .from(invitations)
    .where(isNull(invitations.acceptedAt));
  const invitedBefore = await db
    .select({ memberId: invitations.memberId })
    .from(invitations)
    .where(
      inArray(
        invitations.memberId,
        db
          .select({ id: members.id })
          .from(members)
          .where(sql`${members.email} is null`),
      ),
    );
  const anyInvitation = new Set(invitedBefore.map((i) => i.memberId));
  const record = new Map(records.map((r) => [r.id, r]));
  const onTable = new Map(table.members.map((m) => [m.id, m]));
  const accountEmail = new Map(accountRows.map((a) => [a.id, a.email]));
  // Whose email isn't any officer's to change.
  const givers = await permissionGivers(
    db,
    records.filter((r) => !r.removedAt).map((r) => r.id),
  );
  // Statuses only someone who can change permissions gives or takes away.
  const giving = can(access, "change-permissions")
    ? new Map<string, string>()
    : await givingStatuses(db);
  const emailHeldFor = new Map<string, string>();
  const resetAt = new Map(accountRows.map((a) => [a.id, a.twoStepResetAt]));
  for (const r of records) {
    const at = r.accountId && resetAt.get(r.accountId);
    const why = at && (await emailHeld(db, shownFirstName(r), at));
    if (why) emailHeldFor.set(r.id, why);
  }
  const waiting = new Map(
    pendingChanges.map((p) => [
      p.identifier.slice("email-change:".length),
      String((JSON.parse(p.value) as { email: string }).email).toLowerCase(),
    ]),
  );
  const invitationOf = new Map(openInvitations.map((i) => [i.memberId, i]));
  // Who has each address now; an address given out by an earlier row counts.
  const owner = new Map<string, string>();
  for (const r of records) {
    if (r.email) owner.set(r.email.toLowerCase(), r.id);
    const signIn = r.accountId && accountEmail.get(r.accountId);
    if (signIn) owner.set(signIn.toLowerCase(), r.id);
  }
  for (const [memberId, address] of waiting) owner.set(address, memberId);

  const plan: Plan = {
    members: [],
    skipped: [],
    leftOut,
    unchanged: 0,
    writes: [],
  };

  /** A cell of a column other than Email, checked and in its stored form. */
  function read(column: Column, cell: string): Read {
    const bad = (label: SkipLabel, reason: string): Read => ({ label, reason });
    if (column.id === "status") {
      const option = column.options!.find(
        (o) => squash(o.label) === squash(cell),
      );
      return option
        ? { value: option.value, shown: option.label }
        : bad(
            "Bad status",
            `“${cell}” isn't a status in the app. Use ${either(column.options!.map((o) => o.label))}.`,
          );
    }
    const field = column.fieldId ? fields.get(column.fieldId) : undefined;
    if (!field) return bad("Bad value", `“${cell}” can't be used.`);
    const notADate = () => bad("Bad date", `“${cell}” isn't a date.`);
    let value: string | null = cell;
    if (column.type === "birthday") value = readBirthday(cell);
    else if (column.type === "date") value = readDate(cell);
    else if (column.type === "choice") {
      value = field.options.find((o) => squash(o) === squash(cell)) ?? null;
      if (value === null) {
        return bad(
          "Bad choice",
          `“${cell}” isn't one of ${column.label}'s choices.`,
        );
      }
    }
    if (value === null) return notADate();
    const problem = checkAnswer(field, value);
    if (problem) {
      if (field.key === "phone") {
        return bad("Bad phone", `“${cell}” isn't a phone number.`);
      }
      if (field.key === "birth-year" || column.type === "date") {
        return notADate();
      }
      // Only over-long text is left.
      return bad("Bad value", problem);
    }
    if (field.key === "phone") value = formatPhone(value);
    return { value, shown: value };
  }

  const nameAt = headings.findIndex((h) => squash(h) === "name");
  rows.forEach((row, index) => {
    const id = idOf(row);
    const member = record.get(id);
    // A deleted account's row goes by what the file calls it.
    const name =
      member && !member.deletedAt
        ? memberName(member)
        : cleanCell(row[nameAt] ?? "");
    const skip = (label: SkipLabel, reason: string) => {
      plan.skipped.push({ row: index + 1, name, label, reason });
    };
    if (!id) return skip("No App ID", "This row's App ID is empty.");
    if (counts.get(id)! > 1) {
      return skip(
        "Duplicate",
        `This App ID is on ${counts.get(id)} rows. Neither is used.`,
      );
    }
    if (!member) {
      return skip("Unknown App ID", `No member has App ID ${id.slice(0, 8)}.`);
    }
    if (member.deletedAt) {
      return skip(
        "Account deleted",
        "This account was deleted, so nothing about it can be changed.",
      );
    }
    const current = onTable.get(id);
    if (member.removedAt || !current) {
      return skip(
        "Removed",
        `${name} was removed from the chapter. Restore them first.`,
      );
    }
    const first = shownFirstName(member);

    const write: Write = { memberId: id, columns: {}, answers: [] };
    const details: Detail[] = [];
    // Changes this person may not make: reported, without losing the rest.
    const refused: string[] = [];
    let claimed: string | null = null;
    let unusable = false;
    const unusableFor = (label: SkipLabel, reason: string) => {
      unusable = true;
      skip(label, reason);
    };
    for (const { at, column } of used) {
      const cell = cleanCell(row[at] ?? "");
      if (!cell) continue;
      if (column.id === "email") {
        const signIn = member.accountId
          ? (accountEmail.get(member.accountId) ?? null)
          : null;
        const have = signIn ?? member.email;
        const address = cell.toLowerCase();
        if (address === have?.toLowerCase()) continue;
        if (signIn && waiting.get(id) === address) continue;
        if (!newEmailInput.safeParse(cell).success) {
          unusableFor("Bad email", `“${cell}” isn't an email address.`);
          continue;
        }
        const holder = owner.get(address);
        if (holder && holder !== id) {
          unusableFor(
            "Email in use",
            `${memberName(record.get(holder)!)} already uses this address.`,
          );
          continue;
        }
        const allowed = signIn ? resets && id !== actorId : corrects;
        if (!allowed) {
          refused.push(
            !signIn
              ? `Changing ${first}'s email needs the permission to manage members.`
              : id === actorId
                ? "Change your own sign-in email in Settings, under Account."
                : `Changing ${first}'s sign-in email needs the permission to force a password reset.`,
          );
          continue;
        }
        const held = !givers.has(id)
          ? signIn && emailHeldFor.get(id)
          : signIn
            ? `${first} can change permissions, so only ${first} can change this email, in Settings.`
            : !can(access, "change-permissions") && onlyGivers(first);
        if (held) {
          refused.push(held);
          continue;
        }
        claimed = address;
        const detail: Detail = {
          column: column.label,
          was: have ?? "",
          now: cell,
        };
        if (signIn) {
          write.linkEmail = cell;
          detail.signsInWith = signIn;
        } else {
          write.columns.email = cell;
          const invitation = invitationOf.get(id);
          if (invitation) {
            const isHeld = !!invitation.held;
            write.invite = { invitationId: invitation.id, held: isHeld };
            if (member.email && !isHeld) {
              write.oldEmail = {
                email: member.email,
                bouncedAt: member.bouncedAt,
              };
            }
            if (isHeld) detail.held = true;
            detail.effect = isHeld
              ? "invitation"
              : member.email
                ? "new-invitation"
                : "invitation";
          } else if (!member.email && !anyInvitation.has(id)) {
            write.invite = { invitationId: null, held: true };
            detail.held = true;
            detail.effect = "invitation";
          }
        }
        details.push(detail);
        continue;
      }
      // A cell that reads as HQ shows it changes nothing, even where the
      // stored value wouldn't pass today's checks.
      const was = shownValue(current, column);
      if (cell === was) continue;
      const result = read(column, cell);
      if ("label" in result) {
        unusableFor(result.label, result.reason);
        continue;
      }
      if (result.value === (current.values[column.id] ?? "")) continue;
      if (column.id === "status") {
        const lets =
          giving.get(result.value) ?? giving.get(current.values.status ?? "");
        if (lets) {
          refused.push(statusRefusal([lets]));
          continue;
        }
        write.accountTypeId = result.value;
      } else {
        const field = fields.get(column.fieldId!)!;
        if (field.key === "phone") {
          write.columns.phone = result.value;
        } else if (field.key === "pronouns") {
          write.columns.pronouns = result.value;
        } else if (field.key === "birthday") {
          write.columns.birthdayMonth = Number(result.value.slice(0, 2));
          write.columns.birthdayDay = Number(result.value.slice(3));
        } else {
          write.answers.push({ fieldId: field.id, value: result.value });
        }
      }
      details.push({
        column: column.label,
        was,
        now:
          column.type === "birthday"
            ? shownValue(asIf(current, column, result.value), column)
            : result.shown,
      });
    }
    if (unusable) return;
    for (const reason of refused) skip("Can't change", reason);
    if (details.length === 0) {
      if (refused.length === 0) plan.unchanged++;
      return;
    }
    if (claimed) owner.set(claimed, id);
    plan.members.push({
      memberId: id,
      name,
      firstName: first,
      initials: current.initials,
      photoUrl: current.photoUrl,
      details,
    });
    plan.writes.push(write);
  });
  return plan;
}
