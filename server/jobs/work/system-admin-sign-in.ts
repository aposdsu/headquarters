import {
  sendSystemAdminSignInEmail,
  SYSTEM_ADMIN_SIGN_IN_KIND,
} from "../../email/system-admin-sign-in.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // Telling a system admin what happened to their own sign-in.
    [SYSTEM_ADMIN_SIGN_IN_KIND]: sendSystemAdminSignInEmail(),
  },
} satisfies Work;
