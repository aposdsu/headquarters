import {
  PASSWORD_CHANGED_KIND,
  sendPasswordChangedEmail,
} from "../../email/password-changed.ts";
import {
  RESET_EMAIL_KIND,
  sendPasswordResetEmail,
} from "../../email/password-reset.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // A link to set a new password, from Forgot password.
    [RESET_EMAIL_KIND]: sendPasswordResetEmail(),
    // That their password was changed, or set for the first time.
    [PASSWORD_CHANGED_KIND]: sendPasswordChangedEmail(),
  },
} satisfies Work;
