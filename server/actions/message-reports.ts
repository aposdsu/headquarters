import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  reportedMessage,
  type ReportedMessage,
} from "../../lib/messages/parts/reports.ts";
import type { CallBody, CallName } from "../../lib/messages/contract.ts";
import { NOTE_LENGTH } from "../../lib/messages/report-reasons.ts";
import { messageId } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chatMembers,
  chats,
  members,
  messageReports,
  messageSendingOff,
  type ReportedDetail,
} from "../db/schema.ts";
import { loadNamesOrFormer } from "../members/name.ts";
import { canRemove, reportView } from "../message-reports.ts";
import { membersChanged } from "../messages/access.ts";
import {
  aboutOf,
  handlesReports,
  REPORT_RECORD,
  reportedMessageId,
  type Report,
} from "../messages/reports.ts";
import {
  callMessages,
  messagesService,
  ServiceUnavailable,
} from "../messages/service.ts";
import {
  tellLookedAt,
  tellReported,
  tellSendingChanged,
} from "../notifications/message-reported.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  defineAction,
  defineRead,
  InvalidInput,
  NotFound,
  type Action,
} from "./define.ts";

// Reporting a message or a group, and what the executive board and admins do
// with the report. What was reported, the note and the reason are private:
// they never go in an audit entry, a log or an error.

const FEATURE = "messages" as const;
/**
 * Postgres refuses these in text and JSON. Left in, anyone could write a
 * message that can't be reported.
 */
const storable = (text: string) => text.replace(/[\0\p{Cs}]/gu, "\uFFFD");
const note = z.string().trim().max(NOTE_LENGTH).transform(storable).optional();
const uuid = z.uuid().lowercase();

const storableMessage = (m: ReportedMessage): ReportedMessage => ({
  ...m,
  text: storable(m.text),
  earlier: m.earlier.map((e) => ({ ...e, text: storable(e.text) })),
  poll: m.poll && { options: m.poll.options.map(storable) },
  files: m.files.map((f) => ({ ...f, name: storable(f.name) })),
});

/** A failed write's own error quotes what it was given, so this one takes its place. */
async function withoutValues<T>(write: PromiseLike<T>): Promise<T> {
  try {
    return await write;
  } catch {
    throw new Error("Couldn't save a message report.");
  }
}

/** One call to the messages service, refused in these words when it isn't answered. */
async function ask<N extends CallName>(
  name: N,
  about: string,
  body: CallBody<N>,
  failed: string,
) {
  try {
    const service = messagesService();
    if (!service) throw new ServiceUnavailable();
    return await callMessages(service, name, { about, body });
  } catch (error) {
    if (error instanceof ServiceUnavailable) throw new InvalidInput("", failed);
    throw error;
  }
}

// ---- Reporting ----

const NOT_SENT = "Couldn't send the report. Try again.";

const reportInput = z.object({
  // Made by the browser, so sending it twice makes one.
  id: uuid,
  chatId: uuid,
  /** Null for a report about the group itself. */
  messageId: messageId.nullable(),
  reason: z.enum(["harassment", "unsafe", "spam", "other"]),
  note,
  /**
   * The edit time the member's screen showed for each message it showed, so the
   * copy holds that wording and not an edit made after.
   */
  seenEdits: z
    .record(messageId, z.number().int().nullable())
    .refine((seen) => Object.keys(seen).length <= 11)
    .optional(),
});
type ReportInput = z.output<typeof reportInput>;

/** This same report, or this member's earlier one about the same message. */
async function sentAlready(
  db: Database,
  memberId: string,
  { id, chatId, messageId }: ReportInput,
): Promise<{ id: string; existing: true } | null> {
  const [same] = await db
    .select({ by: messageReports.reporterMemberId })
    .from(messageReports)
    .where(eq(messageReports.id, id));
  // Someone else's id: that says nothing about their report.
  if (same && same.by !== memberId) throw new NotFound("That message");
  if (same) return { id, existing: true };
  if (messageId === null) return null;
  const [earlier] = await db
    .select({ id: messageReports.id })
    .from(messageReports)
    .where(
      and(
        eq(messageReports.reporterMemberId, memberId),
        eq(messageReports.chatId, chatId),
        eq(messageReports.kind, "message"),
        eq(reportedMessageId, messageId),
      ),
    );
  return earlier ? { id: earlier.id, existing: true } : null;
}

/**
 * The group's name, description and photo with who set each, as this member
 * could see them: for someone who's out of it, only what was set before they
 * went. Null when there's nothing to report.
 */
async function groupDetails(
  db: Database,
  memberId: string,
  chatId: string,
): Promise<Report["groupDetails"]> {
  const [chat] = await db.select().from(chats).where(eq(chats.id, chatId));
  if (!chat || chat.kind === "direct") return null;
  const places = await db
    .select({ leftAt: chatMembers.leftAt })
    .from(chatMembers)
    .where(
      and(eq(chatMembers.chatId, chatId), eq(chatMembers.memberId, memberId)),
    );
  const left = places.map((p) => p.leftAt?.getTime() ?? Infinity);
  const until = Math.max(-Infinity, ...left);
  const details: NonNullable<Report["groupDetails"]> = {};
  const values = {
    name: chat.name,
    description: chat.description,
    photo: chat.photoFileId,
  };
  for (const what of ["name", "description", "photo"] as const) {
    const value = values[what];
    const set = chat.detailsSet[what];
    if (!value) continue;
    if (until !== Infinity && !(set && Date.parse(set.at) <= until)) continue;
    details[what] = {
      value,
      memberId: set?.memberId ?? null,
      at: set?.at ?? null,
    } satisfies ReportedDetail;
  }
  return Object.keys(details).length > 0 ? details : null;
}

/** Asks the service for the copy before anything is saved, so nothing is when it can't be reached. */
const copyReported = defineRead({
  input: reportInput,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const sent = await sentAlready(db, actor.memberId, input);
    if (sent) return { sent, messages: [], photoId: null };
    const [place] = await db
      .select({ id: chatMembers.id })
      .from(chatMembers)
      .where(
        and(
          eq(chatMembers.chatId, input.chatId),
          eq(chatMembers.memberId, actor.memberId),
        ),
      )
      .limit(1);
    if (!place) throw new NotFound("That message");
    const details =
      input.messageId === null
        ? await groupDetails(db, actor.memberId, input.chatId)
        : null;
    const photoId = details?.photo?.value ?? null;
    const { found, messages } = await ask(
      "report",
      input.chatId,
      {
        reportId: input.id,
        messageId: input.messageId,
        reporterId: actor.memberId,
        photoId,
        seenEdits: input.seenEdits,
      },
      NOT_SENT,
    );
    if (!found) throw new NotFound("That message");
    if (input.messageId === null) return { sent: null, messages: [], photoId };
    const reported = messages.at(-1);
    if (reported?.id !== input.messageId) throw new InvalidInput("", NOT_SENT);
    // Nobody reports themselves.
    if (reported.from === actor.memberId) throw new NotFound("That message");
    return { sent: null, messages, photoId: null };
  },
});

const saveReport = defineAction({
  name: "messages.report",
  input: reportInput.extend({
    messages: z.array(reportedMessage).max(11),
    /** The group photo the service copied, from the step before. */
    photoId: z.string().nullable(),
  }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const group = input.messageId === null;
    const details = group
      ? await groupDetails(tx, actor.memberId, input.chatId)
      : null;
    if (group && !details) throw new NotFound("That group");
    // A photo changed since the copy was made would show as unavailable.
    if (details?.photo && details.photo.value !== input.photoId)
      delete details.photo;
    const report = tx
      .insert(messageReports)
      .values({
        id: input.id,
        kind: group ? "group" : "message",
        chatId: input.chatId,
        messages: input.messages.map(storableMessage),
        groupDetails: details,
        reporterMemberId: actor.memberId,
        reportedMemberId: input.messages.at(-1)?.from ?? null,
        reason: input.reason,
        note: input.note || null,
      })
      .onConflictDoNothing()
      .returning({
        id: messageReports.id,
        reportedMemberId: messageReports.reportedMemberId,
        groupDetails: messageReports.groupDetails,
      });
    const [saved] = await withoutValues(report);
    if (saved) {
      await tellReported(tx, saved);
      return { id: saved.id, existing: false };
    }
    // The same report, sent twice at once.
    const sent = await sentAlready(tx, actor.memberId, input);
    if (!sent) throw new NotFound("That message");
    return sent;
  },
  // It would show officers who reported whom.
  audit: () => null,
});

/** Reports someone else's message, or a group's name, description and photo. */
export const reportMessage: Action<{ id: string; existing: boolean }> = async (
  db,
  actor,
  input,
) => {
  const copied = await copyReported(db, actor, input);
  if (!copied.ok) return copied;
  const { sent, messages, photoId } = copied.data;
  if (sent) return { ok: true, data: sent };
  return saveReport(db, actor, { ...(input as object), messages, photoId });
};

// ---- What the executive board and admins do ----

const oneReport = z.object({ reportId: uuid });

/** A report this member may handle, or `NotFound`. `lock` holds it for changing. */
async function theirReport(
  db: Database,
  memberId: string,
  reportId: string,
  { lock = false } = {},
): Promise<Report> {
  if (!handlesReports(await loadAccess(db, memberId))) {
    throw new NotFound("That report");
  }
  const one = db
    .select()
    .from(messageReports)
    .where(eq(messageReports.id, reportId));
  const [report] = await (lock ? one.for("update") : one);
  if (!report || aboutOf(report).includes(memberId)) {
    throw new NotFound("That report");
  }
  return report;
}

/** An entry that names nobody in the report. */
const entry = (summary: string, reportId: string) => ({
  summary,
  recordType: REPORT_RECORD,
  recordId: reportId,
  recordName: "",
});

/** Opens a report, which the audit log records every time. */
export const openReport = defineAction({
  name: "message-reports.open",
  input: oneReport,
  // Admins and the executive board; checked in `run`, here and in the actions
  // below, since it's who they are rather than a permission.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) =>
    reportView(
      tx,
      actor.memberId,
      await theirReport(tx, actor.memberId, input.reportId),
    ),
  audit: (_input, report) => entry("Opened a message report", report.id),
});

/** The report again after something was done with it, by someone who has it open. */
export const reportAfter = defineRead({
  input: oneReport,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) =>
    reportView(
      db,
      actor.memberId,
      await theirReport(db, actor.memberId, input.reportId),
    ),
});

export type ReportFileAddress = {
  id: string;
  /** Null when the service has no copy, or none yet. */
  address: { show: string; download: string } | null;
};

/**
 * Where the report's own copies of these files are, for a while. Asked for only
 * once someone chooses to see one.
 */
export const reportFiles = defineRead({
  input: oneReport.extend({ fileIds: z.array(uuid).min(1).max(200) }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }): Promise<ReportFileAddress[]> => {
    const report = await theirReport(db, actor.memberId, input.reportId);
    const { files } = await ask(
      "report-links",
      report.id,
      { fileIds: input.fileIds },
      "Couldn't load it. Try again.",
    );
    const { address } = messagesService()!;
    return files.map(({ id, addresses }) => ({
      id,
      address: addresses && {
        show: address + addresses.full,
        download: address + addresses.download,
      },
    }));
  },
});

/** Closes a report, and tells whoever sent it that someone looked. Closing one that's closed already changes nothing. */
export const closeReport = defineAction({
  name: "message-reports.close",
  input: oneReport.extend({ note }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { reportId } = input;
    const report = await theirReport(tx, actor.memberId, reportId, {
      lock: true,
    });
    if (report.closedAt) return { changed: false };
    const closing = tx
      .update(messageReports)
      .set({
        closedAt: now(),
        closedByMemberId: actor.memberId,
        closingNote: input.note || null,
      })
      .where(eq(messageReports.id, reportId));
    await withoutValues(closing);
    await tellLookedAt(tx, report);
    return { changed: true };
  },
  audit: (input, r) =>
    r.changed ? entry("Closed a message report", input.reportId) : null,
});

export const reopenReport = defineAction({
  name: "message-reports.reopen",
  input: oneReport,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { reportId } = input;
    const report = await theirReport(tx, actor.memberId, reportId, {
      lock: true,
    });
    if (!report.closedAt) return { changed: false };
    await tx
      .update(messageReports)
      .set({ closedAt: null, closedByMemberId: null, closingNote: null })
      .where(eq(messageReports.id, reportId));
    return { changed: true };
  },
  audit: (input, r) =>
    r.changed ? entry("Reopened a message report", input.reportId) : null,
});

/** Removes the message from its chat, or answers that somebody already has. */
const removeFromChat = defineRead({
  input: oneReport,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const report = await theirReport(db, actor.memberId, input.reportId);
    const reported = report.messages.at(-1);
    if (!report.chatId || !reported) throw new NotFound("That message");
    if (!canRemove(report)) return { removed: false };
    return ask(
      "remove-reported",
      report.chatId,
      { reportId: report.id, messageId: reported.id },
      "Couldn't remove the message. Try again.",
    );
  },
});

const saveRemoval = defineAction({
  name: "message-reports.remove-message",
  input: oneReport,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { reportId } = input;
    const report = await theirReport(tx, actor.memberId, reportId);
    // Every report about that message, whoever sent it.
    const saved = await tx
      .update(messageReports)
      .set({
        messageRemovedAt: now(),
        messageRemovedByMemberId: actor.memberId,
      })
      .where(
        and(
          eq(messageReports.chatId, report.chatId!),
          eq(messageReports.kind, "message"),
          eq(reportedMessageId, report.messages.at(-1)!.id),
          isNull(messageReports.messageRemovedAt),
        ),
      )
      .returning({ id: messageReports.id });
    // None when the same report was asked twice at once, and the other saved it.
    return { removed: saved.length > 0 };
  },
  audit: (input, r) =>
    r.removed ? entry("Removed a reported message", input.reportId) : null,
});

/**
 * Removes the reported message for everyone in its chat. The report keeps its
 * copy. `removed` is false when it was already deleted or removed.
 */
export const removeReportedMessage: Action<{ removed: boolean }> = async (
  db,
  actor,
  input,
) => {
  const answer = await removeFromChat(db, actor, input);
  if (!answer.ok || !answer.data.removed) return answer;
  return saveRemoval(db, actor, input);
};

const oneMember = oneReport.extend({
  /** Who the report is about, or one of them for a group's. */
  memberId: uuid,
});

/** Who the report is about, by name, or `NotFound` for anyone else. */
async function whoIsReported(
  tx: Database,
  memberId: string,
  input: z.output<typeof oneMember>,
) {
  const report = await theirReport(tx, memberId, input.reportId);
  if (!aboutOf(report).includes(input.memberId)) {
    throw new NotFound("That member");
  }
  const names = await loadNamesOrFormer(tx, [input.memberId]);
  return names.get(input.memberId)!.name;
}

/** The member is told their sending changed, so the entry names them. */
const sendingEntry = (
  summary: string,
  input: { memberId: string },
  r: { changed: boolean; name: string },
) =>
  r.changed
    ? {
        summary,
        recordType: "member",
        recordId: input.memberId,
        recordName: r.name,
      }
    : null;

/** Stops the member from writing, reacting, voting and starting chats. They can still read. */
export const turnOffSending = defineAction({
  name: "message-reports.turn-off-sending",
  input: oneMember,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const name = await whoIsReported(tx, actor.memberId, input);
    const off = await tx
      .insert(messageSendingOff)
      .values({
        memberId: input.memberId,
        turnedOffByMemberId: actor.memberId,
        reportId: input.reportId,
      })
      .onConflictDoNothing()
      .returning({ memberId: messageSendingOff.memberId });
    if (off.length > 0) {
      await membersChanged(tx, [input.memberId]);
      await tellSendingChanged(tx, input.memberId, "off");
    }
    return { changed: off.length > 0, name };
  },
  audit: (input, r) =>
    sendingEntry("Turned off sending messages for a member", input, r),
});

/**
 * Lets the member write again. It asks for no report: theirs may be deleted by
 * now, and nobody's sending stays off because of that.
 */
export const turnOnSending = defineAction({
  name: "message-reports.turn-on-sending",
  input: z.object({ memberId: uuid }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { memberId } = input;
    const [member] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.id, memberId), isNull(members.deletedAt)));
    if (
      !member ||
      // An officer doesn't turn on their own.
      memberId === actor.memberId ||
      !handlesReports(await loadAccess(tx, actor.memberId))
    ) {
      throw new NotFound("That member");
    }
    const name = (await loadNamesOrFormer(tx, [memberId])).get(memberId)!.name;
    const on = await tx
      .delete(messageSendingOff)
      .where(eq(messageSendingOff.memberId, memberId))
      .returning({ memberId: messageSendingOff.memberId });
    if (on.length > 0) {
      await membersChanged(tx, [memberId]);
      await tellSendingChanged(tx, memberId, "on");
    }
    return { changed: on.length > 0, name };
  },
  audit: (input, r) =>
    sendingEntry("Turned on sending messages for a member", input, r),
});
