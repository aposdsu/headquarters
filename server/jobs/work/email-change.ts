import {
  CHANGED_KIND,
  CONFIRM_KIND,
  INVITATION_MOVED_KIND,
  NOTICE_KIND,
  sendChangedEmail,
  sendConfirmEmail,
  sendInvitationMovedEmail,
  sendNoticeEmail,
} from "../../email-change.ts";
import type { Work } from "../handlers.ts";

export default {
  // Changing a sign-in email: the link to the new address, and what the old
  // address is told when an officer asks and once it's confirmed.
  // Also what an address is told when the invitation sent to it goes elsewhere.
  handlers: {
    [CONFIRM_KIND]: sendConfirmEmail(),
    [NOTICE_KIND]: sendNoticeEmail(),
    [CHANGED_KIND]: sendChangedEmail(),
    [INVITATION_MOVED_KIND]: sendInvitationMovedEmail(),
  },
} satisfies Work;
