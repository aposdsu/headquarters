import {
  sendTwoStepCodeEmail,
  TWO_STEP_CODE_KIND,
} from "../../email/two-step-code.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A two-step sign-in code a member asked for.
    [TWO_STEP_CODE_KIND]: sendTwoStepCodeEmail(),
  },
} satisfies Work;
