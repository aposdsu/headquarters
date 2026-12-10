import { eq } from "drizzle-orm";
import { z } from "zod";
import { groups } from "../db/schema.ts";
import { defineAction } from "./define.ts";

/** Renames a group. The example action that proves the pattern (#26). */
export const renameGroup = defineAction({
  name: "groups.rename",
  input: z.object({
    groupId: z.uuid(),
    name: z.string().trim().min(1).max(80),
  }),
  permission: "manage-groups-and-positions",
  run: async ({ tx, input }) => {
    const [group] = await tx
      .update(groups)
      .set({ name: input.name })
      .where(eq(groups.id, input.groupId))
      .returning({ id: groups.id, name: groups.name });
    if (!group) throw new Error("That group doesn't exist.");
    return group;
  },
  audit: (_input, group) => ({
    summary: "Renamed a group",
    recordType: "group",
    recordId: group.id,
    recordName: group.name,
  }),
});
