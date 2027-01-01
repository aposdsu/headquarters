import { eq } from "drizzle-orm";
import { z } from "zod";
import { chapterSettings } from "../db/schema.ts";
import { getAlertRecipients, storeAlertRecipients } from "../meter-alerts.ts";
import { defineSystemAction } from "./define.ts";

// Who gets the usage alerts, and the advisor's email address. One save for
// both, so a refused half never leaves the other saved. Only the system admin
// changes them (the Settings page's Server Action checks the visit first).

const BAD_EMAIL = "Enter an email address, like name@example.com.";
const ADVISOR_EMAIL = "advisorEmail";

const input = z.object({
  // Who gets every alert besides the system admins, who always do.
  memberIds: z.array(z.uuid()).max(100),
  // The advisor's address, which alerts and the overdue backup email go to.
  // Empty removes it, so nothing is sent to the advisor.
  email: z
    .string()
    .trim()
    .max(254, BAD_EMAIL)
    .pipe(z.union([z.literal(""), z.email(BAD_EMAIL)], BAD_EMAIL)),
});

const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

export const saveAlertSettings = defineSystemAction({
  name: "system.alert-settings",
  input,
  run: async ({ tx, input: { memberIds, email } }) => {
    const people = await getAlertRecipients(tx);
    const [row] = await tx
      .select({ value: chapterSettings.value })
      .from(chapterSettings)
      .where(eq(chapterSettings.name, ADVISOR_EMAIL));
    const peopleChanged = !sameIds(people, memberIds);
    const emailChanged = (row?.value ?? "") !== email;
    if (peopleChanged) await storeAlertRecipients(tx, memberIds);
    if (emailChanged && !email) {
      await tx
        .delete(chapterSettings)
        .where(eq(chapterSettings.name, ADVISOR_EMAIL));
    } else if (emailChanged) {
      await tx
        .insert(chapterSettings)
        .values({ name: ADVISOR_EMAIL, value: email })
        .onConflictDoUpdate({
          target: chapterSettings.name,
          set: { value: email },
        });
    }
    return { peopleChanged, emailChanged };
  },
  // Nothing saved that differs from what was there leaves no entry. The
  // address is someone's own, so its entry says only that it changed.
  audit: ({ email }, { peopleChanged, emailChanged }) => [
    ...(peopleChanged
      ? [
          {
            summary: "Changed who gets the alerts",
            recordType: "alert-settings",
            recordId: "recipients",
            recordName: "Alerts",
          },
        ]
      : []),
    ...(emailChanged
      ? [
          {
            summary: email
              ? "Changed the advisor's email address"
              : "Cleared the advisor's email address",
            recordType: "alert-settings",
            recordId: ADVISOR_EMAIL,
            recordName: "The advisor",
            ...(email ? {} : { verb: "removed" as const }),
            change: { field: "Email address", withheld: true as const },
          },
        ]
      : []),
  ],
});
