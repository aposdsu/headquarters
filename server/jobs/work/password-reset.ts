import {
  RESET_EMAIL_KIND,
  sendPasswordResetEmail,
} from "../../email/password-reset.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A link to set a new password, from Forgot password.
    [RESET_EMAIL_KIND]: sendPasswordResetEmail(),
  },
} satisfies Work;
