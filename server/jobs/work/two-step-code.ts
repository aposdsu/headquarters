import {
  sendTwoStepCodeEmail,
  TWO_STEP_CODE_KIND,
} from "../../email/two-step-code.ts";
import {
  sendTwoStepResetEmail,
  TWO_STEP_RESET_KIND,
} from "../../email/two-step-reset.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A two-step sign-in code a member asked for.
    [TWO_STEP_CODE_KIND]: sendTwoStepCodeEmail(),
    // Telling someone their two-step sign-in was reset.
    [TWO_STEP_RESET_KIND]: sendTwoStepResetEmail(),
  },
} satisfies Work;
