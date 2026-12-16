import { z } from "zod";
import {
  adminLevels,
  TWO_STEP_LEVELS,
  twoStepSummary,
} from "../../lib/two-step.ts";
import { saveTwoStepSettings } from "../two-step.ts";
import { defineSystemAction } from "./define.ts";

// The system admin's two-step sign-in rules. Only the system admin changes
// them (its Settings page's Server Action checks the visit first).

const level = z.enum(TWO_STEP_LEVELS);

const input = z
  .object({
    everyone: level,
    admins: level,
    app: z.boolean(),
    email: z.boolean(),
  })
  .refine((i) => i.app || i.email, {
    path: ["kinds"],
    message: "Choose at least one kind.",
  })
  // Admins never get less than everyone.
  .refine((i) => adminLevels(i.everyone).includes(i.admins), {
    path: ["admins"],
    message: "Can't be lower than Everyone's setting.",
  });

export const saveTwoStepSettingsAsSystemAdmin = defineSystemAction({
  name: "accounts.two-step-settings",
  input,
  run: ({ tx, input }) => saveTwoStepSettings(tx, input),
  audit: (input) => ({
    summary: `Set two-step sign-in to ${twoStepSummary(input).toLowerCase()}`,
    recordType: "two-step-settings",
    recordId: "two-step-sign-in",
    recordName: "Two-step sign-in",
  }),
});
