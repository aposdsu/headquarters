import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CHAPTER_SETTING_DEFAULTS,
  CHAPTER_SETTING_LABELS,
  type ChapterSettingName,
  chapterSettingsSchema,
  getChapterSettings,
} from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { chapterSettings, storedFiles } from "../db/schema.ts";
import { fieldEntries, type FieldChange } from "../audit-changes.ts";
import { importSendTime, moveHeldInvitations } from "../invitations.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { keepingAccessInStep } from "../messages/access.ts";
import { queueSettings } from "../messages/queue.ts";
import { TERM_REFUSAL } from "../permissions/givers.ts";
import { readObjectStart } from "../storage/client.ts";
import {
  removeStoredFileAfterCommit,
  type StoredFile,
} from "../storage/files.ts";
import { followTimeZone, movingTimes } from "../time-zone-change.ts";
import {
  changingTerm,
  defineAction,
  defineRead,
  InvalidInput,
  lockLastAdminCheck,
  wouldBeRefused,
} from "./define.ts";

const PERMISSION = "change-chapter-settings";

export type Entries = [ChapterSettingName, string | boolean | number | null][];

export async function writeChapterSettings(tx: Database, entries: Entries) {
  const cleared = entries.filter(([, v]) => v === null).map(([k]) => k);
  // Saved as text: a yes-or-no setting as "true" or "false", a number as its digits.
  const saved = entries.flatMap(([name, value]) =>
    value === null ? [] : [{ name, value: String(value) }],
  );
  if (cleared.length) {
    await tx
      .delete(chapterSettings)
      .where(inArray(chapterSettings.name, cleared));
  }
  if (saved.length) {
    await tx
      .insert(chapterSettings)
      .values(saved)
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: sql`excluded.value` },
      });
  }
}

/**
 * What choosing this time zone would do, for the form to ask about: why it
 * would be refused, or what still to come would show another time.
 * Nothing's saved.
 */
export const describeTimeZoneChange = defineRead({
  input: chapterSettingsSchema.pick({ timeZone: true }),
  permission: PERMISSION,
  feature: "chapter-setup",
  run: async ({ db, actor, input: { timeZone } }) => {
    const refused = await wouldBeRefused(db, async (tx) => {
      await lockLastAdminCheck(tx);
      await changingTerm(
        tx,
        actor,
        PERMISSION,
        TERM_REFUSAL.timeZone(timeZone),
        () => writeChapterSettings(tx, [["timeZone", timeZone]]),
      );
    });
    const { timeZone: from } = await getChapterSettings(db);
    return { refused, ...(await movingTimes(db, from, timeZone)) };
  },
});

/** Changes one or more chapter settings. Null puts a setting back to its default. */
export const changeChapterSettings = defineAction({
  name: "chapter-settings.change",
  input: chapterSettingsSchema
    .partial()
    .refine((s) => Object.keys(s).length > 0, "Change at least one setting."),
  permission: PERMISSION,
  run: async ({ tx, actor, input }) => {
    // The time zone decides what day it is, and so which term's officers have
    // their permissions. First, so what's read below holds until it's saved.
    const zone = "timeZone" in input;
    if (zone) await lockLastAdminCheck(tx);
    const entries = Object.entries(input) as Entries;
    const held = await importSendTime(tx);
    const was = await getChapterSettings(tx);
    const before = was.timeZone;
    const after = input.timeZone ?? CHAPTER_SETTING_DEFAULTS.timeZone;
    await (zone
      ? keepingAccessInStep(tx, () =>
          changingTerm(
            tx,
            actor,
            PERMISSION,
            TERM_REFUSAL.timeZone(after),
            () => writeChapterSettings(tx, entries),
          ),
        )
      : writeChapterSettings(tx, entries));
    if ("name" in input || "appName" in input) await queueSettings(tx);
    if (zone) {
      await followTimeZone(tx, before, after);
      if (held.invitationsOn) await moveHeldInvitations(tx, held.sentAt);
      // Moves the daily sweep to 6:00 am in the new zone. A new key each
      // time: the handler reads the zone when it runs, so repeats are harmless.
      await queueSideEffect(tx, {
        key: `sweep-schedule:${crypto.randomUUID()}`,
        kind: "sweep-schedule",
        payload: {},
      });
    }
    const now = await getChapterSettings(tx);
    return entries.map(([name]) => ({
      name,
      before: was[name],
      after: now[name],
    }));
  },
  audit: (_input, changed) =>
    fieldEntries(
      {
        summary: `Changed the chapter's ${changed.map((c) => CHAPTER_SETTING_LABELS[c.name]).join(", ")}`,
        recordType: "chapter-settings",
        recordId: "chapter",
        recordName: "Chapter settings",
      },
      changed.map((c) => settingChange(c.name, c.before, c.after)),
    ),
});

/**
 * A setting's change as the log keeps it. The address for replies may be
 * someone's own, so it's never kept; a logo's file key means nothing to read.
 */
function settingChange(
  name: ChapterSettingName,
  before: unknown,
  after: unknown,
): FieldChange {
  const label = CHAPTER_SETTING_LABELS[name];
  const field = label.charAt(0).toUpperCase() + label.slice(1);
  if (name === "contactEmail") {
    return before === after ? null : { field, withheld: true };
  }
  if (name === "logoFileKey") {
    return {
      field,
      before: before ? "Set" : null,
      after: after ? "Set" : null,
    };
  }
  return { field, before: settingWords(before), after: settingWords(after) };
}

function settingWords(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * Sets where replies to HQ's emails go; with none, to the account HQ sends
 * from. The record never holds the address: it may be someone's own, which
 * goes when their account does.
 */
export const setReplyAddress = defineAction({
  name: "chapter-settings.set-reply-address",
  input: chapterSettingsSchema.pick({ contactEmail: true }),
  permission: PERMISSION,
  feature: "chapter-setup",
  run: async ({ tx, input }) => {
    const { contactEmail: before } = await getChapterSettings(tx);
    const after = input.contactEmail;
    if (after === before) return null;
    if (after === null) {
      await tx
        .delete(chapterSettings)
        .where(eq(chapterSettings.name, "contactEmail"));
    } else {
      await tx
        .insert(chapterSettings)
        .values({ name: "contactEmail", value: after })
        .onConflictDoUpdate({
          target: chapterSettings.name,
          set: { value: after },
        });
    }
    return { removed: after === null };
  },
  audit: (_input, change) =>
    change && {
      summary: change.removed
        ? "Removed the address for replies"
        : "Changed the address for replies",
      recordType: "chapter-settings",
      recordId: "chapter",
      recordName: "Chapter settings",
      ...(change.removed ? { verb: "removed" as const } : {}),
      change: { field: "Address for replies", withheld: true },
    },
});

/** Saved logos are a 512-pixel PNG; PNG keeps the logo's transparent background. */
export const LOGO_SIZE = 512;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from a PNG's header, or null when it isn't a PNG. */
function pngSize(head: Uint8Array | null): [number, number] | null {
  if (!head || head.length < 24) return null;
  if (PNG_SIGNATURE.some((b, i) => head[i] !== b)) return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

/** The live stored file at this key, locked, or none. */
async function storedFileAt(tx: Database, key: string | undefined) {
  if (!key) return undefined;
  const [file] = await tx
    .select()
    .from(storedFiles)
    .where(and(eq(storedFiles.key, key), isNull(storedFiles.deletedAt)))
    .for("update");
  return file;
}

/**
 * Makes this stored file the chapter's logo: a PNG of exactly 512 × 512,
 * which the browser makes (lib/prepare-logo.ts) and the server checks from
 * the file's header. Null removes the logo; undefined is an upload that
 * isn't there to use. Either way the previous logo's file is deleted, `by`
 * whoever made the change (null for a system admin, who is no member).
 */
export async function replaceChapterLogo(
  tx: Database,
  file: StoredFile | null | undefined,
  by: string | null,
): Promise<{ removed: boolean }> {
  const [current] = await tx
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "logoFileKey"))
    .for("update");
  let key: string | null = null;
  if (file !== null) {
    const retry = "The logo didn't upload correctly. Upload it again.";
    if (!file) throw new InvalidInput("fileId", retry);
    const size =
      file.contentType === "image/png"
        ? pngSize(await readObjectStart(file.bucket, file.key, 24))
        : null;
    if (!size) {
      throw new InvalidInput(
        "fileId",
        "Choose a PNG file. PNGs keep the logo's transparent background.",
      );
    }
    if (size[0] !== LOGO_SIZE || size[1] !== LOGO_SIZE) {
      throw new InvalidInput("fileId", retry);
    }
    key = file.key;
    await tx
      .insert(chapterSettings)
      .values({ name: "logoFileKey", value: key })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: key },
      });
  } else {
    await tx
      .delete(chapterSettings)
      .where(eq(chapterSettings.name, "logoFileKey"));
  }
  const previous = await storedFileAt(tx, current?.value);
  if (previous && previous.key !== key) {
    await removeStoredFileAfterCommit(
      tx,
      previous,
      by,
      key ? "Replaced by a new logo" : "Logo removed",
    );
  }
  return { removed: key === null };
}

/** Sets the chapter's logo to a confirmed upload of the member's own, or removes it (null). */
export const setChapterLogo = defineAction({
  name: "chapter-settings.set-logo",
  input: z.object({ fileId: z.uuid().nullable() }),
  permission: PERMISSION,
  feature: "chapter-setup",
  run: async ({ tx, actor, input }) => {
    if (!input.fileId) return replaceChapterLogo(tx, null, actor.memberId);
    const [file] = await tx
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.id, input.fileId),
          eq(storedFiles.uploadedBy, actor.memberId),
          eq(storedFiles.kind, "logo"),
          isNotNull(storedFiles.confirmedAt),
          isNull(storedFiles.deletedAt),
        ),
      );
    return replaceChapterLogo(tx, file, actor.memberId);
  },
  audit: (_input, { removed }) => ({
    summary: removed
      ? "Removed the chapter's logo"
      : "Changed the chapter's logo",
    recordType: "chapter-settings",
    recordId: "chapter",
    recordName: "Chapter settings",
  }),
});
