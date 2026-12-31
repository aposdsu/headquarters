import { z } from "zod";
import { now } from "../clock.ts";
import { memberPreferences } from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import { membersChanged } from "../messages/access.ts";
import { loadAccess } from "../permissions/check.ts";
import { isPreferenceName, preferences } from "../preferences.ts";
import { defineAction, NotFound } from "./define.ts";

// Saving one of a member's own display choices. The name must be registered in
// server/preferences.ts and the value must satisfy that name's schema; what's
// saved is the schema's output, so a schema that trims or strips keeps doing so.
const input = z
  .object({ name: z.string().max(64), value: z.unknown() })
  .transform((raw, ctx) => {
    if (!isPreferenceName(raw.name)) {
      ctx.addIssue({
        code: "custom",
        path: ["name"],
        message: "That isn't a preference the app keeps.",
      });
      return z.NEVER;
    }
    const parsed = preferences[raw.name].schema.safeParse(raw.value);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({
          code: "custom",
          path: ["value", ...issue.path],
          message: issue.message,
        });
      }
      return z.NEVER;
    }
    return { name: raw.name, value: parsed.data };
  });

/** Saves the member's own value for one preference; there's no way to name another member. */
export const savePreference = defineAction({
  name: "preferences.save",
  input,
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    // A preference of a feature still being built is saved only while the
    // feature is on for the member, so it looks like it doesn't exist.
    const { feature } = preferences[input.name];
    if (
      feature &&
      !(await isOn(tx, feature, await loadAccess(tx, actor.memberId)))
    ) {
      throw new NotFound("That preference");
    }
    await tx
      .insert(memberPreferences)
      .values({ memberId: actor.memberId, ...input })
      .onConflictDoUpdate({
        target: [memberPreferences.memberId, memberPreferences.name],
        set: { value: input.value, updatedAt: now() },
      });
    if (input.name === "messages") await membersChanged(tx, [actor.memberId]);
    return { memberId: actor.memberId, name: input.name };
  },
  audit: (_input, { memberId, name }) => ({
    summary: "Saved a display preference",
    recordType: "member-preference",
    recordId: memberId,
    recordName: name,
  }),
});
