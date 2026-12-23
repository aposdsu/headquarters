import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { members, sharedFiles } from "../db/schema.ts";
import type { ErrorClient } from "../errors.ts";
import { minutesToCheck } from "../event-minutes-daily.ts";
import { isOn, isOnForAnyone } from "../features/check.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import { deliverSoon, queuedWorkIn } from "../jobs/outbox.ts";
import { recheckLinkedFile, type LinkRecheck } from "../links/check.ts";
import { sendNotification } from "../notifications/send.ts";
import { loadAccess } from "../permissions/check.ts";
import { holdersOf } from "../permissions/last-admin.ts";

// Every morning HQ opens each shared file, and each event's minutes, the way a
// member's browser would, without anyone's account. One that no longer opens
// is marked and whoever added it is told once; one that opens again loses its
// mark. A file uploaded from HQ also gets the date it last changed in Drive: a
// new version can reach Drive with HQ never hearing of it, when Google didn't
// answer or the page was closed.

const FEATURE = "shared-files";
// Asked at once, so a few hundred files take seconds.
const BATCH = 10;

type Known = Exclude<LinkRecheck, { opens: "unknown" }>;
type Unknown = Extract<LinkRecheck, { opens: "unknown" }>["why"];

/** A link HQ keeps, and what to do with the check's answer. */
export type LinkToCheck = {
  url: string;
  driveFileId: string | null;
  resourceKey: string | null;
  /** Answers whether an email was queued. */
  save: (found: Known) => Promise<boolean>;
};

type Checked = Pick<
  typeof sharedFiles.$inferSelect,
  "id" | "driveFileId" | "addedByMemberId" | "unavailableAt" | "uploaded"
>;

/** Every shared file; none while the feature is off. On for some people only still counts. */
async function sharedFilesToCheck(db: Database): Promise<LinkToCheck[]> {
  if (!(await isOnForAnyone(db, FEATURE))) return [];
  const files = await db
    .select({
      id: sharedFiles.id,
      url: sharedFiles.url,
      driveFileId: sharedFiles.driveFileId,
      resourceKey: sharedFiles.resourceKey,
      addedByMemberId: sharedFiles.addedByMemberId,
      unavailableAt: sharedFiles.unavailableAt,
      uploaded: sharedFiles.uploaded,
    })
    .from(sharedFiles)
    .orderBy(sharedFiles.addedAt);
  return files.map((file) => ({
    ...file,
    save: (found) => save(db, file, found),
  }));
}

/**
 * Checks every shared file and every event's minutes. Google not answering is
 * reported, not thrown: a failed task makes QStash repeat the whole sweep,
 * which wouldn't bring Google back. A database error still throws once the
 * other files are done, so that retry can help.
 */
export function checkSharedFiles(errors: ErrorClient): DailyTask {
  return async ({ db, qstash }) => {
    const links = [
      ...(await sharedFilesToCheck(db)),
      ...(await minutesToCheck(db)),
    ];
    const failures: unknown[] = [];
    let queued = false;
    const checkAll = async (list: LinkToCheck[]) => {
      const unknown: Unknown[] = [];
      for (let i = 0; i < list.length; i += BATCH) {
        const batch = list.slice(i, i + BATCH);
        const answers = await Promise.all(batch.map(recheckLinkedFile));
        for (const [n, link] of batch.entries()) {
          const answer = answers[n]!;
          if (answer.opens === "unknown") {
            unknown.push(answer.why);
            continue;
          }
          try {
            const told = await link.save(answer);
            queued ||= told;
          } catch (error) {
            failures.push(error);
          }
        }
      }
      return unknown;
    };

    await checkAll(links.filter((l) => !l.driveFileId));
    const inDrive = links.filter((l) => l.driveFileId);
    const unknown = await checkAll(inDrive);
    if (unknown.length > 0) {
      errors.captureException(
        new Error(whatWentWrong(unknown, inDrive.length)),
        { properties: { source: "daily-sweep", check: "shared-files" } },
      );
    }
    if (queued) await deliverSoon(qstash);
    if (failures.length > 0) {
      throw new AggregateError(failures, "Some checked files weren't saved");
    }
  };
}

/** For error tracking: counts only, never which files. */
function whatWentWrong(unknown: Unknown[], of: number): string {
  if (unknown.includes("no-api-key")) {
    return "GOOGLE_API_KEY isn't set, so files in Google Drive weren't checked";
  }
  const disagree = unknown.filter((why) => why === "answers-disagree").length;
  const silent = unknown.length - disagree;
  return [
    `Google Drive's daily check of ${of} files left ${unknown.length} as they were:`,
    silent > 0 && `Google gave no answer for ${silent}.`,
    disagree > 0 &&
      `Google said it can't find ${disagree} that still open for anyone, so the API key may not work.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Saves what the check found, and tells people when a file stopped opening. Answers whether an email was queued. */
async function save(
  db: Database,
  file: Checked,
  found: Known,
): Promise<boolean> {
  const at = now();
  const opens = found.opens === "yes";
  const changedAt = opens && file.uploaded ? found.modifiedAt : null;
  if (opens || file.unavailableAt) {
    await db
      .update(sharedFiles)
      .set({
        checkedAt: at,
        ...(opens ? { unavailableAt: null } : {}),
        // Never back: it can be recorded while this runs.
        ...(changedAt && {
          fileModifiedAt: sql`greatest(${sharedFiles.fileModifiedAt}, ${changedAt.toISOString()}::timestamptz)`,
        }),
      })
      .where(eq(sharedFiles.id, file.id));
    return false;
  }
  return db.transaction(async (tx) => {
    // Only the sweep that marks it tells anyone.
    const [marked] = await tx
      .update(sharedFiles)
      .set({ checkedAt: at, unavailableAt: at })
      .where(
        and(eq(sharedFiles.id, file.id), isNull(sharedFiles.unavailableAt)),
      )
      .returning({ name: sharedFiles.name });
    if (!marked) return false;
    for (const memberId of await whoToTell(tx, file.addedByMemberId)) {
      await sendNotification(tx, {
        // The time is in the key, so a file that breaks again tells them again.
        key: `file-stopped-opening:${file.id}:${at.toISOString()}:${memberId}`,
        memberId,
        category: "announcements",
        kind: "file-stopped-opening",
        icon: "circle-alert",
        text: [
          { text: marked.name, bold: true },
          {
            text: file.driveFileId
              ? " stopped opening. Fix its sharing in Drive, or remove it."
              : " stopped opening. Ask its owner to share it again, or remove it.",
          },
        ],
        href: "/files?status=gone",
        email: { subject: `${marked.name} stopped opening` },
      });
    }
    return queuedWorkIn(tx);
  });
}

/** Whoever added the file, or everyone who manages shared files once they've left the chapter. */
async function whoToTell(tx: Database, adderId: string): Promise<string[]> {
  const inChapter = async (ids: string[]) =>
    (
      await tx
        .select({ id: members.id })
        .from(members)
        .where(and(inArray(members.id, ids), isNull(members.removedAt)))
    ).map((m) => m.id);
  const adder = await inChapter([adderId]);
  if (adder.length > 0) return adder;
  const managers = await inChapter([
    ...(await holdersOf(tx, "manage-shared-files")),
  ]);
  const told: string[] = [];
  for (const id of managers) {
    if (await isOn(tx, FEATURE, await loadAccess(tx, id))) told.push(id);
  }
  return told;
}
