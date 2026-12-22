// Helpers for the minutes specs. Not a test file. Every call makes its own
// event, members and Drive file, so parallel tests never share anything. Drive
// is the fake Google's (fake-google-server.ts); nothing reaches Google.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  eventMinutes,
  events,
  grants,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { googleURL } from "../support/ports";
import { makeAudienceEvent } from "./events-helpers";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";

/** When a Drive file made here was last changed: recent, so no year is shown. */
export const EDITED = new Date(Date.now() - 3 * 86_400_000);

/** A file in the fake Drive: a Doc in a chapter shared drive that anyone can open, unless told otherwise. */
export async function driveDoc(
  settings: {
    name?: string;
    mimeType?: string;
    owner?: string;
    /** Left out, a chapter shared drive; null for a file in its owner's own Drive. */
    driveId?: string | null;
    anyone?: boolean;
  } = {},
) {
  const id = `1${randomUUID().replace(/-/g, "")}`;
  const {
    name = `Meeting minutes ${tag()}`,
    mimeType = "application/vnd.google-apps.document",
    driveId = "exec-shared-drive",
    ...rest
  } = settings;
  const response = await fetch(`${googleURL}/__fake/drive-file`, {
    method: "POST",
    body: JSON.stringify({
      id,
      name,
      mimeType,
      modifiedTime: EDITED.toISOString(),
      ...(driveId ? { driveId } : {}),
      ...rest,
    }),
  });
  if (!response.ok)
    throw new Error(`The fake Google answered ${response.status}.`);
  const url = `https://docs.google.com/document/d/${id}/edit`;
  return {
    id,
    name,
    url,
    /** What Google's picker gives back for it. */
    picked: { id, name, mimeType, url },
  };
}

/**
 * A meeting only one account type can see, with a signed-in organiser who may
 * edit it, a member of that type and a member outside it.
 */
export async function makeMeeting() {
  const t = tag();
  const db = getDb();
  const type = await makeAccountType(`Minutes ${t}`);
  const organiser = await makeMember({
    lastName: `Organiser${t}`,
    signIn: true,
  });
  const [role] = await db
    .insert(roles)
    .values({ name: `Events ${t}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "edit-all-calendars" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: organiser.id });
  const member = await makeMember({
    lastName: `Brother${t}`,
    signIn: true,
    typeId: type.id,
  });
  const outsider = await makeMember({
    lastName: `Outsider${t}`,
    signIn: true,
  });
  const title = `Chapter meeting ${t}`;
  const eventId = await makeAudienceEvent({
    title,
    whoCanSee: { accountTypeIds: [type.id] },
  });
  await db
    .update(events)
    .set({ organiserMemberId: organiser.id })
    .where(eq(events.id, eventId));
  return { eventId, title, type, organiser, member, outsider };
}

/** Minutes put straight into the table, as if linked before the test. */
export async function seedMinutes(
  eventId: string,
  doc: { id: string; name: string; url: string },
  linkedBy: string,
  over: { unavailable?: boolean } = {},
) {
  await getDb()
    .insert(eventMinutes)
    .values({
      eventId,
      driveFileId: doc.id,
      url: doc.url,
      name: doc.name,
      fileModifiedAt: EDITED,
      linkedByMemberId: linkedBy,
      unavailableAt: over.unavailable ? new Date() : null,
    });
}

/** The Doc linked to the event now, or null. */
export async function minutesDoc(eventId: string) {
  const [row] = await getDb()
    .select({ id: eventMinutes.driveFileId })
    .from(eventMinutes)
    .where(eq(eventMinutes.eventId, eventId));
  return row?.id ?? null;
}

/** The kinds of the notifications about this event that the member has. */
export async function minutesNotices(memberId: string, eventId: string) {
  const { rows } = await getDb().$client.query(
    "select kind from notifications where member_id = $1 and href = $2 and kind like 'minutes-%' order by created_at",
    [memberId, `/events/${eventId}`],
  );
  return (rows as { kind: string }[]).map((r) => r.kind);
}
