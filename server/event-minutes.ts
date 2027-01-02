import { eq, isNull } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { eventMinutes, members } from "./db/schema.ts";
import {
  canEditEvent,
  canSeeEvent,
  getEvent,
  runsEvent,
  type EventDetail,
} from "./events.ts";
import { forcedSwitch, isOn, switchState } from "./features/check.ts";
import {
  checkLinkedFile,
  whyNotOpening,
  type LinkedFile,
} from "./links/check.ts";
import { takeRead } from "./links/previews.ts";
import { readableUrl } from "../lib/links/address.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { can, type Access } from "./permissions/check.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";
import { refusePicker } from "./shared-files/check.ts";
import { driveFileId } from "./shared-files/drive.ts";
import { mapIn } from "./in-turn.ts";

// An event's minutes: a Google Doc in the chapter's Drive, linked on the
// event's page. HQ keeps the link, never the document. Only members who can
// see the event see its minutes or hear about them.

export const MINUTES_FEATURE = "minutes";
/** Minutes are on the event's page, so they need events on too. */
export const MINUTES_FEATURES = ["events", MINUTES_FEATURE] as const;
const GOOGLE_DOC = "application/vnd.google-apps.document";

export type EventMinutes = {
  url: string;
  /** The Doc's own name. */
  name: string;
  /** When the Doc last changed, as Google last said. */
  modifiedAt: Date | null;
  linkedById: string | null;
  /** The daily check found it no longer opens for anyone. */
  unavailable: boolean;
};

/** Whether the member has event pages and minutes switched on. */
export async function hasMinutesOn(
  db: Database,
  access: Access,
): Promise<boolean> {
  for (const feature of MINUTES_FEATURES) {
    if (!(await isOn(db, feature, access))) return false;
  }
  return true;
}

/** The event's minutes, or null when there are none or the member can't see the event. */
export async function getEventMinutes(
  db: Database,
  access: Access,
  eventId: string,
): Promise<EventMinutes | null> {
  if (!(await hasMinutesOn(db, access))) return null;
  const event = await getEvent(db, eventId);
  if (!event || !canSeeEvent(access, event)) return null;
  const [row] = await db
    .select()
    .from(eventMinutes)
    .where(eq(eventMinutes.eventId, eventId));
  return row
    ? {
        url: row.url,
        name: row.name,
        modifiedAt: row.fileModifiedAt,
        linkedById: row.linkedByMemberId,
        unavailable: row.unavailableAt !== null,
      }
    : null;
}

/**
 * Whether the member may link, change or unlink the event's minutes. Managing
 * shared files doesn't show anyone an event they can't see.
 */
export function canLinkMinutes(access: Access, event: EventDetail): boolean {
  return (
    canSeeEvent(access, event) &&
    // A suggestion isn't on the calendar yet, and its page has no minutes.
    !event.suggestion &&
    (runsEvent(access, event) ||
      canEditEvent(access, event) ||
      can(access, "manage-shared-files"))
  );
}

/** The members in the chapter who can see the event and have events and minutes switched on. */
export async function whoHearsOfMinutes(
  db: Database,
  event: EventDetail,
): Promise<string[]> {
  const inChapter = (
    await db
      .select({ id: members.id })
      .from(members)
      .where(isNull(members.removedAt))
  ).map((m) => m.id);
  const forEveryone = await mapIn(
    db,
    MINUTES_FEATURES,
    async (feature) =>
      forcedSwitch(feature) ?? (await switchState(db, feature)) === "everyone",
  );
  if (
    forEveryone.every(Boolean) &&
    event.whoCanSee === "everyone" &&
    event.calendarWhoCanSee === "everyone"
  ) {
    return inChapter;
  }
  const told: string[] = [];
  // Each is asked the way the event's page asks, so nobody hears of an event
  // the page would hide from them. One after another: inside a transaction
  // they share one connection.
  for (const id of inChapter) {
    if (await hearsOfMinutes(db, event, id)) told.push(id);
  }
  return told;
}

/** Whether a member still in the chapter can see the event and has events and minutes switched on. */
export async function hearsOfMinutes(
  db: Database,
  event: EventDetail,
  memberId: string,
): Promise<boolean> {
  const access = await loadAccessForRender(db, memberId);
  return canSeeEvent(access, event) && (await hasMinutesOn(db, access));
}

/** Tells everyone who can see the event, once for each `stamp`. Answers how many. */
export async function tellOfMinutes(
  tx: Database,
  event: EventDetail,
  happened: "posted" | "updated",
  stamp: string,
): Promise<number> {
  const told = await whoHearsOfMinutes(tx, event);
  const { timeZone } = await getChapterSettings(tx);
  const day = formatChapterTime(event.starts, timeZone, "EEE, MMM d");
  await sendNotificationToMembers(tx, told, {
    key: `minutes-${happened}:${event.id}:${stamp}`,
    category: "events",
    kind: `minutes-${happened}`,
    icon: "file-text",
    text: [
      { text: "Minutes for " },
      { text: event.title, bold: true },
      {
        text: ` on ${day} ${happened === "posted" ? "are posted" : "were updated"}.`,
      },
    ],
    href: `/events/${event.id}`,
    email: {
      subject: `Minutes ${happened === "posted" ? "are posted" : "were updated"}: ${event.title}, ${day}`,
    },
  });
  return told.length;
}

/** Why a link can't be an event's minutes: the first thing that's wrong. */
export type MinutesProblem =
  | {
      status:
        | "not-a-doc"
        | "outside-drive"
        | "already-linked"
        /** A Doc the member picked that only some people can open: HQ can turn on link sharing. */
        | "not-shared"
        | "sign-in"
        | "not-found"
        | "unreachable"
        | "not-a-link";
    }
  /** The picker was signed in to an account that isn't a position account the member holds. */
  | { status: "wrong-account"; accounts: string[] };

/** A Doc that passed every check, as it's saved. */
export type MinutesDoc = LinkedFile & { driveFileId: string };

/**
 * Checks a link for an event's minutes: a Google Doc, in the chapter's Drive,
 * that anyone with the link can open. `accessToken` is Google's short-lived
 * permission from the file picker, sent only for a Doc the member chose with
 * it; it's used for these reads and never kept.
 */
export async function checkMinutesDoc(
  db: Database,
  memberId: string,
  eventId: string,
  input: { url: string; accessToken?: string | undefined },
  options: { countRead?: boolean } = {},
): Promise<{ status: "passed"; doc: MinutesDoc } | MinutesProblem> {
  const url = readableUrl(input.url.trim());
  if (!url) return { status: "not-a-link" };
  const token = input.accessToken;
  if (token) {
    const refused = await refusePicker(db, memberId, token);
    if (refused) return refused;
  }
  const id = driveFileId(url);
  if (id) {
    const [linked] = await db
      .select({ driveFileId: eventMinutes.driveFileId })
      .from(eventMinutes)
      .where(eq(eventMinutes.eventId, eventId));
    if (linked?.driveFileId === id) return { status: "already-linked" };
  }
  if (options.countRead !== false && !(await takeRead(db, memberId))) {
    return { status: "unreachable" };
  }

  const checked = await checkLinkedFile(db, url.href, { accessToken: token });
  const file = checked.opens === "unknown" ? null : checked.file;
  if (file) {
    // A Word file opened in Docs has a Doc's address, so Google's own word
    // for the kind decides when there is one.
    if (file.mimeType ? file.mimeType !== GOOGLE_DOC : file.kind !== "doc") {
      return { status: "not-a-doc" };
    }
    // Its page opens, but Google gave no details, so where it lives isn't known.
    if (!file.mimeType) return { status: "unreachable" };
    if (!file.inChapterDrive) return { status: "outside-drive" };
  }
  if (checked.opens === "yes") {
    return {
      status: "passed",
      doc: { ...checked.file, driveFileId: checked.file.driveFileId! },
    };
  }
  if (checked.opens === "no" && checked.why === "sign-in" && token && file) {
    return { status: "not-shared" };
  }
  return { status: whyNotOpening(checked) };
}
