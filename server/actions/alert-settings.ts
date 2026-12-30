import { eq } from "drizzle-orm";
import { z } from "zod";
import { METER_LABELS, METERS } from "../../lib/alerts.ts";
import { chapterSettings } from "../db/schema.ts";
import { shownMeters, storeAlert } from "../meter-alerts.ts";
import { defineSystemAction, NotFound } from "./define.ts";

// One usage alert's settings. Only the system admin changes them (the Settings
// page's Server Action checks the visit first).

const BAD_LEVEL = "Enter a level from 1 to 100.";
const level = z.number(BAD_LEVEL).int(BAD_LEVEL).min(1, BAD_LEVEL);

const input = z
  .object({
    meter: z.enum(METERS),
    on: z.boolean(),
    first: level.max(100, BAD_LEVEL),
    second: level.max(100, BAD_LEVEL).nullable(),
    pace: z.boolean(),
    me: z.boolean(),
    advisor: z.boolean(),
    memberIds: z.array(z.uuid()).max(100),
  })
  .refine((i) => i.second === null || i.second > i.first, {
    path: ["second"],
    message: "Make the second level higher than the first.",
  })
  .refine((i) => !i.on || i.me || i.advisor || i.memberIds.length > 0, {
    path: ["people"],
    message: "Choose at least one person.",
  });

export const saveAlertSettings = defineSystemAction({
  name: "system.alert-settings",
  input,
  run: async ({ tx, input: { meter, ...alert } }) => {
    if (!(await shownMeters(tx)).includes(meter)) {
      throw new NotFound("That alert");
    }
    await storeAlert(tx, meter, alert);
  },
  audit: ({ meter, on }) => ({
    summary: `${on ? "Saved" : "Turned off"} the ${METER_LABELS[meter].toLowerCase()} alert`,
    recordType: "alert-settings",
    recordId: meter,
    recordName: METER_LABELS[meter],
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
