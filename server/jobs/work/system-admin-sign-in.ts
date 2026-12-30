import {
  sendSystemAdminSignInEmail,
  SYSTEM_ADMIN_SIGN_IN_KIND,
} from "../../email/system-admin-sign-in.ts";
import {
  sendSystemAdminLinkEmail,
  SYSTEM_ADMIN_LINK_KIND,
} from "../../email/system-admin-link.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // Telling a system admin what happened to their own sign-in.
    [SYSTEM_ADMIN_SIGN_IN_KIND]: sendSystemAdminSignInEmail(),
    // The links to a new address and to set a new password.
    [SYSTEM_ADMIN_LINK_KIND]: sendSystemAdminLinkEmail(),
  },
} satisfies Work;
