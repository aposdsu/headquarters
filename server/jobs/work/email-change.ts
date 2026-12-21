import {
  CHANGED_KIND,
  CONFIRM_KIND,
  NOTICE_KIND,
  sendChangedEmail,
  sendConfirmEmail,
  sendNoticeEmail,
} from "../../email-change.ts";
import type { Work } from "../handlers.ts";

export default {
  // Changing a sign-in email: the link to the new address, and what the old
  // address is told when an officer asks and once it's confirmed.
  handlers: {
    [CONFIRM_KIND]: sendConfirmEmail(),
    [NOTICE_KIND]: sendNoticeEmail(),
    [CHANGED_KIND]: sendChangedEmail(),
  },
} satisfies Work;
