import { addMonths, subMonths } from "date-fns";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type { ReportedMessage } from "../lib/messages/parts/reports.ts";
import { defineRead, NotFound } from "./actions/define.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  chatMembers,
  chats,
  members,
  messageReports,
  messageSendingOff,
} from "./db/schema.ts";
import { formerMember, loadNamesOrFormer } from "./members/name.ts";
import { loadRoster } from "./members/roster.ts";
import {
  aboutOf,
  handlesReports,
  isAbout,
  KEEP_MONTHS,
  reportedMessageId,
  type Report,
} from "./messages/reports.ts";
import { queueReportGone } from "./messages/queue.ts";
import { loadAccess } from "./permissions/check.ts";
import { profileViewer } from "./profile-fields.ts";

// What the Message reports pages show, and deleting reports after 12 months.
// Who may see a report is decided in messages/reports.ts.

export type ReportPerson = {
  /** Null for a former member, who has no profile to open. */
  id: string | null;
  name: string;
  firstName: string;
  initials: string;
  photoUrl: string | null;
};

/** These people by id. Someone whose account was deleted is a former member. */
async function loadPeople(
  db: Database,
  viewer: string,
  ids: readonly (string | null)[],
): Promise<(id: string | null) => ReportPerson> {
  const names = await loadNamesOrFormer(
    db,
    ids.flatMap((id) => id ?? []),
  );
  const roster = await loadRoster(
    db,
    await profileViewer(db, await loadAccess(db, viewer)),
  );
  const photos = new Map(roster.members.map((m) => [m.id, m.photoUrl]));
  return (id) => {
    const { name, firstName, initials } =
      (id && names.get(id)) || formerMember("");
    const known = initials ? id : null;
    return {
      id: known,
      name,
      firstName,
      initials,
      photoUrl: (known && photos.get(known)) || null,
    };
  };
}

export type ReportRow = Pick<
  Report,
  "id" | "kind" | "reason" | "createdAt" | "closedAt" | "closingNote"
> & {
  /** Null for a report about a group. */
  reported: ReportPerson | null;
  /** The reported group's name, when it has one. */
  groupName: string | null;
  reporter: ReportPerson;
  closedBy: ReportPerson | null;
};

/** Someone whose sending is off, whether or not a report about them is kept. */
export type SendingOffRow = {
  member: ReportPerson & { id: string };
  since: Date;
  by: ReportPerson;
};

/**
 * Every report this member may open, the open ones and the closed ones, and
 * everyone else in the chapter whose sending is off.
 */
export const listReports = defineRead({
  input: z.object({}),
  // The executive board and admins; checked in `run`.
  permission: "any-member",
  feature: "messages",
  run: async ({ db, actor }) => {
    if (!handlesReports(await loadAccess(db, actor.memberId))) {
      throw new NotFound("That page");
    }
    const rows = await db
      .select({
        id: messageReports.id,
        kind: messageReports.kind,
        reason: messageReports.reason,
        createdAt: messageReports.createdAt,
        closedAt: messageReports.closedAt,
        closingNote: messageReports.closingNote,
        groupDetails: messageReports.groupDetails,
        reporterMemberId: messageReports.reporterMemberId,
        reportedMemberId: messageReports.reportedMemberId,
        closedByMemberId: messageReports.closedByMemberId,
      })
      .from(messageReports)
      .where(sql`not ${isAbout(actor.memberId)}`)
      .orderBy(
        desc(
          sql`coalesce(${messageReports.closedAt}, ${messageReports.createdAt})`,
        ),
        desc(messageReports.id),
      );
    const off = await db
      .select({
        memberId: messageSendingOff.memberId,
        since: messageSendingOff.turnedOffAt,
        by: messageSendingOff.turnedOffByMemberId,
      })
      .from(messageSendingOff)
      .innerJoin(members, eq(members.id, messageSendingOff.memberId))
      .where(
        and(
          ne(members.id, actor.memberId),
          isNull(members.removedAt),
          isNull(members.deletedAt),
        ),
      )
      .orderBy(desc(messageSendingOff.turnedOffAt), asc(members.id));
    const person = await loadPeople(db, actor.memberId, [
      ...rows.flatMap((r) => [
        r.reporterMemberId,
        r.reportedMemberId,
        r.closedByMemberId,
      ]),
      ...off.flatMap((o) => [o.memberId, o.by]),
    ]);
    const all = rows.map(
      ({
        groupDetails,
        reporterMemberId,
        reportedMemberId,
        closedByMemberId,
        ...row
      }): ReportRow => ({
        ...row,
        reported: row.kind === "group" ? null : person(reportedMemberId),
        groupName: groupDetails?.name?.value ?? null,
        reporter: person(reporterMemberId),
        closedBy: row.closedAt ? person(closedByMemberId) : null,
      }),
    );
    return {
      open: all.filter((r) => !r.closedAt),
      closed: all.filter((r) => r.closedAt),
      sendingOff: off.map(({ memberId, since, by }): SendingOffRow => ({
        member: { ...person(memberId), id: memberId },
        since,
        by: person(by),
      })),
    };
  },
});

type Done = { at: Date; by: ReportPerson; byYou: boolean };

export type ReportView = Pick<
  Report,
  "id" | "kind" | "reason" | "note" | "createdAt"
> & {
  deletesAt: Date;
  reporter: ReportPerson;
  /** Null for a report about a group. */
  reported: ReportPerson | null;
  /** Where it was said; null once that chat is gone. */
  chat: {
    kind: (typeof chats.$inferSelect)["kind"];
    name: string | null;
    /** Who's in it now. */
    people: ReportPerson[];
  } | null;
  /** Oldest first: the reported one is the last. */
  messages: (Omit<ReportedMessage, "from"> & { from: ReportPerson })[];
  /** What was reported about a group, as it was then. */
  details: {
    what: "name" | "photo" | "description";
    value: string;
    setBy: ReportPerson | null;
    at: Date | null;
  }[];
  closed: (Done & { note: string | null }) | null;
  removed: Done | null;
  /** Whether there's a message to remove that nobody has removed or deleted. */
  canRemove: boolean;
  /** Whose sending can be turned off, and since when it is. */
  about: (ReportPerson & { id: string; offSince: Date | null })[];
};

export const canRemove = (report: Report) =>
  report.kind === "message" &&
  report.chatId !== null &&
  report.messageRemovedAt === null &&
  !report.messages.at(-1)?.gone;

/** All of a report, for someone `theirReport` let have it. */
export async function reportView(
  db: Database,
  viewer: string,
  report: Report,
): Promise<ReportView> {
  const { chatId } = report;
  const [chat] = chatId
    ? await db
        .select({ kind: chats.kind, name: chats.name })
        .from(chats)
        .where(eq(chats.id, chatId))
    : [];
  const inChat = chatId
    ? await db
        .select({ memberId: chatMembers.memberId })
        .from(chatMembers)
        .where(
          and(
            eq(chatMembers.chatId, chatId),
            sql`${chatMembers.leftAt} is null`,
          ),
        )
        .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id))
    : [];
  const about = aboutOf(report);
  const off = await db
    .select()
    .from(messageSendingOff)
    .where(inArray(messageSendingOff.memberId, about));
  const person = await loadPeople(db, viewer, [
    report.reporterMemberId,
    report.closedByMemberId,
    report.messageRemovedByMemberId,
    ...about,
    ...inChat.map((p) => p.memberId),
    ...report.messages.map((m) => m.from),
  ]);
  const done = (at: Date, by: string | null): Done => ({
    at,
    by: person(by),
    byYou: by === viewer,
  });
  return {
    id: report.id,
    kind: report.kind,
    reason: report.reason,
    note: report.note,
    createdAt: report.createdAt,
    deletesAt: addMonths(report.createdAt, KEEP_MONTHS),
    reporter: person(report.reporterMemberId),
    reported: report.kind === "group" ? null : person(report.reportedMemberId),
    chat: chat
      ? { ...chat, people: inChat.map((p) => person(p.memberId)) }
      : null,
    messages: report.messages.map((m) => ({ ...m, from: person(m.from) })),
    details: (["name", "photo", "description"] as const).flatMap((what) => {
      const detail = report.groupDetails?.[what];
      if (!detail) return [];
      return {
        what,
        value: detail.value,
        setBy: detail.memberId ? person(detail.memberId) : null,
        at: detail.at ? new Date(detail.at) : null,
      };
    }),
    closed: report.closedAt && {
      ...done(report.closedAt, report.closedByMemberId),
      note: report.closingNote,
    },
    removed:
      report.messageRemovedAt &&
      done(report.messageRemovedAt, report.messageRemovedByMemberId),
    canRemove: canRemove(report),
    about: about.flatMap((memberId) => {
      const { id, ...one } = person(memberId);
      const since = off.find((o) => o.memberId === memberId)?.turnedOffAt;
      return id ? { ...one, id, offSince: since ?? null } : [];
    }),
  };
}

/** The ids of the messages this member has reported, so a chat can say so. */
export const reportedByMe = defineRead({
  input: z.object({}),
  permission: "any-member",
  feature: "messages",
  run: async ({ db, actor }) => {
    const rows = await db
      .select({ messageId: reportedMessageId })
      .from(messageReports)
      .where(
        and(
          eq(messageReports.reporterMemberId, actor.memberId),
          eq(messageReports.kind, "message"),
        ),
      );
    return rows.map((r) => r.messageId);
  },
});

/**
 * Deletes reports made 12 months ago or more, and has the messages service
 * delete what it kept for them. Safe to run twice.
 */
export async function deleteOldReports(db: Database): Promise<number> {
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(messageReports)
      .where(lte(messageReports.createdAt, subMonths(now(), KEEP_MONTHS)))
      .returning({ id: messageReports.id });
    for (const { id } of deleted) await queueReportGone(tx, id);
    return deleted.length;
  });
}
