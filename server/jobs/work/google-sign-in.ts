import {
  GOOGLE_SIGN_IN_KIND,
  sendGoogleSignInEmail,
} from "../../email/google-sign-in.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // Telling a member Google was connected to their account, or disconnected.
    [GOOGLE_SIGN_IN_KIND]: sendGoogleSignInEmail(),
  },
} satisfies Work;
