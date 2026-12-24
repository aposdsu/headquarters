import { eq } from "drizzle-orm";
import { z } from "zod";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { chapterSettings } from "../db/schema.ts";
import { isOnForAnyone } from "../features/check.ts";
import { GROUP_LIMIT } from "../messages/chats.ts";
import { queueSettings } from "../messages/queue.ts";
import { SPACE } from "../messages/space.ts";
import { defineSystemAction, NotFound } from "./define.ts";

// The settings of Messages that are the system admin's (the Settings page's
// Server Action checks the visit first).

/** The smallest group: with two people it's a one-to-one. */
const FEWEST = 3;
const BAD_NUMBER = `Enter a number from ${FEWEST} to ${LIMITS.people}.`;

const BAD_SPACE = "Enter a number from 1 to 100.";

/**
 * Saves the most people a group can have, where null is everyone in the chapter,
 * and the gigabytes photos and files may take. The first is read as people are
 * added, so a group already past it keeps everyone; the service is told the
 * second, and past it members can still send text.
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
    spaceGb: z
      .number(BAD_SPACE)
      .int(BAD_SPACE)
      .min(1, BAD_SPACE)
      .max(100, BAD_SPACE),
  }),
  run: async ({ tx, input: { mostPeople, spaceGb } }) => {
    if (!(await isOnForAnyone(tx, "messages"))) throw new NotFound("Messages");
    const space = String(spaceGb);
    await tx
      .insert(chapterSettings)
      .values({ name: SPACE, value: space })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: space },
      });
    await queueSettings(tx);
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
  audit: ({ mostPeople, spaceGb }) => ({
    summary: `Set the most people in a group to ${mostPeople ?? "everyone in the chapter"} and the space for photos and files to ${spaceGb} GB`,
    recordType: "message-settings",
    recordId: "messages",
    recordName: "Messages",
  }),
});
