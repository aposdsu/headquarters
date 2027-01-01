import {
  sendInvitationBatch,
  sendInvitationEmail,
} from "../../email/invite.ts";
import { INVITE_BATCH_KIND, INVITE_EMAIL_KIND } from "../../invitations.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The link that invites someone to join HQ.
    [INVITE_EMAIL_KIND]: sendInvitationEmail(),
    // The same, for the people of an imported spreadsheet, a batch at a time.
    [INVITE_BATCH_KIND]: sendInvitationBatch(),
  },
} satisfies Work;
