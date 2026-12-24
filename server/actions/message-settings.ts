import { eq } from "drizzle-orm";
import { z } from "zod";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { chapterSettings } from "../db/schema.ts";
import { isOnForAnyone } from "../features/check.ts";
import { GROUP_LIMIT } from "../messages/chats.ts";
import { defineSystemAction, NotFound } from "./define.ts";

// The settings of Messages that are the system admin's (the Settings page's
// Server Action checks the visit first).

/** The smallest group: with two people it's a one-to-one. */
const FEWEST = 3;
const BAD_NUMBER = `Enter a number from ${FEWEST} to ${LIMITS.people}.`;

/**
 * Saves the most people a group can have; null is everyone in the chapter. It's
 * read as people are added, so a group already past it keeps everyone.
 */
export const saveMessageSettings = defineSystemAction({
  name: "message-settings.save",
  input: z.object({
    mostPeople: z
      .number(BAD_NUMBER)
      .int(BAD_NUMBER)
      .min(FEWEST, BAD_NUMBER)
      .max(LIMITS.people, BAD_NUMBER)
      .nullable(),
  }),
  run: async ({ tx, input: { mostPeople } }) => {
    if (!(await isOnForAnyone(tx, "messages"))) throw new NotFound("Messages");
    if (mostPeople === null) {
      await tx
        .delete(chapterSettings)
        .where(eq(chapterSettings.name, GROUP_LIMIT));
      return;
    }
    const value = String(mostPeople);
    await tx
      .insert(chapterSettings)
      .values({ name: GROUP_LIMIT, value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
  },
  audit: ({ mostPeople }) => ({
    summary: `Set the most people in a group to ${mostPeople ?? "everyone in the chapter"}`,
    recordType: "message-settings",
    recordId: "group-limit",
    recordName: "Most people in a group",
  }),
});
