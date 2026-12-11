import { inArray, sql } from "drizzle-orm";
import {
  CHAPTER_SETTING_LABELS,
  type ChapterSettingName,
  chapterSettingsSchema,
} from "../chapter-settings.ts";
import { chapterSettings } from "../db/schema.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { defineAction } from "./define.ts";

/** Changes one or more chapter settings. Null puts a setting back to its default. */
export const changeChapterSettings = defineAction({
  name: "chapter-settings.change",
  input: chapterSettingsSchema
    .partial()
    .refine((s) => Object.keys(s).length > 0, "Change at least one setting."),
  permission: "change-chapter-settings",
  run: async ({ tx, input }) => {
    const entries = Object.entries(input) as [
      ChapterSettingName,
      string | null,
    ][];
    const cleared = entries.filter(([, v]) => v === null).map(([k]) => k);
    const saved = entries.flatMap(([name, value]) =>
      value === null ? [] : [{ name, value }],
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
    if ("timeZone" in input) {
      // Moves the daily sweep to 6:00 am in the new zone. A new key each
      // time: the handler reads the zone when it runs, so repeats are harmless.
      await queueSideEffect(tx, {
        key: `sweep-schedule:${crypto.randomUUID()}`,
        kind: "sweep-schedule",
        payload: {},
      });
    }
    return entries.map(([name]) => name);
  },
  // The setting names only, never their values.
  audit: (_input, changed) => ({
    summary: `Changed the chapter's ${changed.map((n) => CHAPTER_SETTING_LABELS[n]).join(", ")}`,
    recordType: "chapter-settings",
    recordId: "chapter",
    recordName: "Chapter settings",
  }),
});
