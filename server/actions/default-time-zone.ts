import { eq } from "drizzle-orm";
import { z } from "zod";
import { fieldEntries } from "../audit-changes.ts";
import { CHAPTER_SETTING_DEFAULTS } from "../chapter-settings.ts";
import { chapterSettings } from "../db/schema.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { setupFinished } from "../setup.ts";
import { followTimeZone } from "../time-zone-change.ts";
import { defineSystemAction } from "./define.ts";
import { writeChapterSettings } from "./chapter-settings.ts";

/** Whether the browser's zone name is one this server can show times in. */
function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// A new copy shows times in UTC until the chapter's time zone is saved. The
// system admin who finishes signing in first sets it to their browser's zone,
// once: a zone that's been saved, or a chapter whose setup is finished, is
// never changed by this. It's kept and followed like any other change of zone.

export const setDefaultTimeZone = defineSystemAction({
  name: "system.default-time-zone",
  input: z.object({
    timeZone: z.string().max(64).refine(isTimeZone, "Unknown time zone."),
  }),
  run: async ({ tx, input: { timeZone } }) => {
    const [saved] = await tx
      .select({ name: chapterSettings.name })
      .from(chapterSettings)
      .where(eq(chapterSettings.name, "timeZone"));
    if (saved || (await setupFinished(tx))) return null;
    const before = CHAPTER_SETTING_DEFAULTS.timeZone;
    if (timeZone === before) return null;
    await writeChapterSettings(tx, [["timeZone", timeZone]]);
    await followTimeZone(tx, before, timeZone);
    // Moves the daily sweep to 6:00 am in the new zone.
    await queueSideEffect(tx, {
      key: `sweep-schedule:${crypto.randomUUID()}`,
      kind: "sweep-schedule",
      payload: {},
    });
    return { before, after: timeZone };
  },
  audit: (_input, changed) =>
    changed
      ? fieldEntries(
          {
            summary: "Set the chapter's time zone to the browser's",
            recordType: "chapter-settings",
            recordId: "chapter",
            recordName: "Chapter settings",
          },
          [
            {
              field: "Time zone",
              before: changed.before,
              after: changed.after,
            },
          ],
        )
      : null,
});
