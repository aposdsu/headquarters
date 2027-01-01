import { eq } from "drizzle-orm";
import { z } from "zod";
import { chapterSettings } from "../db/schema.ts";
import { storeAlertRecipients } from "../meter-alerts.ts";
import { defineSystemAction } from "./define.ts";

// Who gets the usage alerts. Only the system admin changes them (the Settings
// page's Server Action checks the visit first).

const input = z.object({ memberIds: z.array(z.uuid()).max(100) });

// Who gets every alert besides the system admins, who always do.
export const saveAlertRecipients = defineSystemAction({
  name: "system.alert-settings",
  input,
  run: async ({ tx, input: { memberIds } }) => {
    await storeAlertRecipients(tx, memberIds);
  },
  audit: () => ({
    summary: "Changed who gets the alerts",
    recordType: "alert-settings",
    recordId: "recipients",
    recordName: "Alerts",
  }),
});

const BAD_EMAIL = "Enter an email address, like name@example.com.";

// The advisor's email address, which alerts and the overdue backup email go to.
// Clearing it removes the row, so nothing is sent to the advisor.
export const saveAdvisorEmail = defineSystemAction({
  name: "system.advisor-email",
  input: z.object({
    email: z
      .string()
      .trim()
      .max(254, BAD_EMAIL)
      .pipe(z.union([z.literal(""), z.email(BAD_EMAIL)], BAD_EMAIL)),
  }),
  run: async ({ tx, input: { email } }) => {
    const name = "advisorEmail";
    if (!email) {
      await tx.delete(chapterSettings).where(eq(chapterSettings.name, name));
      return;
    }
    await tx
      .insert(chapterSettings)
      .values({ name, value: email })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: email },
      });
  },
  // The address is someone's own, so the entry says only that it changed.
  audit: ({ email }) => ({
    summary: email
      ? "Changed the advisor's email address"
      : "Cleared the advisor's email address",
    recordType: "alert-settings",
    recordId: "advisorEmail",
    recordName: "The advisor",
    ...(email ? {} : { verb: "removed" as const }),
    change: { field: "Email address", withheld: true },
  }),
});
