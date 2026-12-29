import { eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { eventMinutes, events } from "../db/schema.ts";
import {
  canLinkMinutes,
  checkMinutesDoc,
  hasMinutesOn,
  MINUTES_FEATURE,
  tellOfMinutes,
  whoHearsOfMinutes,
  type MinutesProblem,
} from "../event-minutes.ts";
import { canSeeEvent, getEvent, type EventDetail } from "../events.ts";
import { readableUrl } from "../../lib/links/address.ts";
import { loadAccess } from "../permissions/check.ts";
import { driveFileId, shareWithAnyone } from "../shared-files/drive.ts";
import {
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";
import { linkUrl, pickerToken } from "./shared-files.ts";

// Linking a Google Doc as an event's minutes, changing it and unlinking it:
// the event's organiser and chairs, whoever may edit it, and people who
// manage shared files, for an event they can see.

const link = z.object({
  eventId: z.uuid(),
  url: linkUrl,
  accessToken: pickerToken.optional(),
});

/** What the Link minutes dialog shows for a link. */
export type MinutesCheck =
  | {
      status: "passed";
      doc: { name: string; url: string };
      /** How many members linking it tells. */
      notifies: number;
      /** The name of the minutes it takes the place of. */
      replaces: string | null;
      /** HQ just turned on link sharing for it. */
      turnedOn?: true;
    }
  | MinutesProblem;

/** The event, for someone who may link its minutes. One they can't see answers as if it didn't exist. */
async function eventToLink(
  db: Database,
  actor: Actor,
  eventId: string,
): Promise<EventDetail> {
  const event = await getEvent(db, eventId);
  const access = await loadAccess(db, actor.memberId);
  if (
    !event ||
    !canSeeEvent(access, event) ||
    !(await hasMinutesOn(db, access))
  ) {
    throw new NotFound("That event");
  }
  if (!canLinkMinutes(access, event)) throw new Forbidden();
  return event;
}

const linkedTo = async (db: Database, eventId: string) =>
  (
    await db
      .select({
        name: eventMinutes.name,
        driveFileId: eventMinutes.driveFileId,
      })
      .from(eventMinutes)
      .where(eq(eventMinutes.eventId, eventId))
  )[0] ?? null;

async function lookAt(
  db: Database,
  actor: Actor,
  event: EventDetail,
  input: z.output<typeof link>,
  options?: { countRead?: boolean },
): Promise<MinutesCheck> {
  const checked = await checkMinutesDoc(
    db,
    actor.memberId,
    event.id,
    input,
    options,
  );
  if (checked.status !== "passed") return checked;
  return {
    status: "passed",
    doc: { name: checked.doc.title, url: checked.doc.url },
    notifies: (await whoHearsOfMinutes(db, event)).length,
    replaces: (await linkedTo(db, event.id))?.name ?? null,
  };
}

/** What the link is like, for the Link minutes dialog. A read: it changes nothing in HQ. */
export const checkMinutesLink = defineRead({
  input: link,
  permission: "any-member",
  feature: MINUTES_FEATURE,
  run: async ({ db, actor, input }) =>
    lookAt(db, actor, await eventToLink(db, actor, input.eventId), input),
});

/**
 * Turns on "Anyone with the link can view" for a Doc the member picked, with
 * the permission the picker gave them, then checks it again. It changes who
 * can open a chapter file, so it's in the audit log.
 */
export const turnOnMinutesSharing = defineAction({
  name: "events.turn-on-minutes-sharing",
  input: link.required({ accessToken: true }),
  permission: "any-member",
  feature: MINUTES_FEATURE,
  run: async ({ tx, actor, input }): Promise<MinutesCheck> => {
    const event = await eventToLink(tx, actor, input.eventId);
    const uncounted = { countRead: false };
    const before = await lookAt(tx, actor, event, input, uncounted);
    if (before.status !== "not-shared") return before;
    const id = driveFileId(readableUrl(input.url)!)!;
    if (!(await shareWithAnyone(id, input.accessToken))) {
      return { status: "sign-in" };
    }
    const after = await lookAt(tx, actor, event, input, uncounted);
    return after.status === "passed" ? { ...after, turnedOn: true } : after;
  },
  audit: (input, checked) =>
    checked.status === "passed" && checked.turnedOn
      ? {
          summary: "Turned on link sharing for a Drive file",
          recordType: "drive-file",
          recordId: driveFileId(readableUrl(input.url)!)!,
          recordName: checked.doc.name,
        }
      : null,
});

const REFUSALS: Record<MinutesProblem["status"], string> = {
  "not-a-doc": "Minutes have to be a Google Doc.",
  "outside-drive": "This Doc isn't in the chapter's Drive.",
  "already-linked": "These are already this event's minutes.",
  "not-shared": "Only people given access can open it.",
  "sign-in": "It asks people to sign in.",
  "not-found": "That page doesn't exist.",
  unreachable: "The app couldn't reach it.",
  "not-a-link": "That isn't a link.",
  "wrong-account": "Choose the file with a position account you hold.",
};

/**
 * Links a Doc as the event's minutes, in place of any before it, checking it
 * again first, and tells everyone who can see the event.
 */
export const linkMinutes = defineAction({
  name: "events.link-minutes",
  input: link,
  permission: "any-member",
  feature: MINUTES_FEATURE,
  run: async ({ tx, actor, input }) => {
    const { id: eventId } = await eventToLink(tx, actor, input.eventId);
    // The check reads the link and Google while the transaction is open, but
    // before anything is locked, and a read is capped at a few seconds.
    const checked = await checkMinutesDoc(tx, actor.memberId, eventId, input, {
      countRead: false,
    });
    if (checked.status !== "passed") {
      throw new InvalidInput("url", REFUSALS[checked.status]);
    }
    const { doc } = checked;
    // One change to an event's minutes at a time, so a double submit links once.
    await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, eventId))
      .for("update");
    // Read again: who can see it, or who may link, may have changed while
    // Google was asked.
    const event = await eventToLink(tx, actor, eventId);
    const before = await linkedTo(tx, event.id);
    if (before?.driveFileId === doc.driveFileId) {
      throw new InvalidInput("url", REFUSALS["already-linked"]);
    }
    const at = now();
    const row = {
      driveFileId: doc.driveFileId,
      resourceKey: doc.resourceKey,
      url: doc.url,
      name: doc.title,
      fileModifiedAt: doc.modifiedAt,
      linkedByMemberId: actor.memberId,
      linkedAt: at,
      unavailableAt: null,
      checkedAt: at,
    };
    await tx
      .insert(eventMinutes)
      .values({ eventId: event.id, ...row })
      .onConflictDoUpdate({ target: eventMinutes.eventId, set: row });
    const notified = await tellOfMinutes(
      tx,
      event,
      "posted",
      `${doc.driveFileId}:${at.toISOString()}`,
    );
    return { name: doc.title, notified, changed: before !== null };
  },
  audit: (input, linked) => ({
    summary: linked.changed
      ? "Changed an event's minutes"
      : "Linked an event's minutes",
    recordType: "event",
    recordId: input.eventId,
    recordName: linked.name,
  }),
});

/** Takes the minutes off the event. The Doc stays in Drive, and nobody is told. */
export const unlinkMinutes = defineAction({
  name: "events.unlink-minutes",
  input: z.object({ eventId: z.uuid() }),
  permission: "any-member",
  feature: MINUTES_FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await eventToLink(tx, actor, input.eventId);
    const [gone] = await tx
      .delete(eventMinutes)
      .where(eq(eventMinutes.eventId, event.id))
      .returning({ name: eventMinutes.name });
    if (!gone) throw new NotFound("Those minutes");
    return gone;
  },
  audit: (input, gone) => ({
    summary: "Unlinked an event's minutes",
    recordType: "event",
    recordId: input.eventId,
    recordName: gone.name,
  }),
});
