import { z } from "zod";
import { METER_LABELS, METERS } from "../../lib/alerts.ts";
import { storeAlert } from "../meter-alerts.ts";
import { defineSystemAction } from "./define.ts";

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
  run: ({ tx, input: { meter, ...alert } }) => storeAlert(tx, meter, alert),
  audit: ({ meter, on }) => ({
    summary: `${on ? "Saved" : "Turned off"} the ${METER_LABELS[meter].toLowerCase()} alert`,
    recordType: "alert-settings",
    recordId: meter,
    recordName: METER_LABELS[meter],
  }),
});
