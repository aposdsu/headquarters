import {
  openInvitations,
  sendInvitationBatch,
  sendInvitationEmail,
} from "../../email/invite.ts";
import {
  bookHeldInvitations,
  INVITATIONS_OPEN_KIND,
  INVITE_BATCH_KIND,
  INVITE_EMAIL_KIND,
} from "../../invitations.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    // The link that invites someone to join HQ.
    [INVITE_EMAIL_KIND]: sendInvitationEmail(),
    // The same, for the people of an imported spreadsheet, a batch at a time.
    [INVITE_BATCH_KIND]: sendInvitationBatch(),
    // The moment the ones held until HQ opens are due.
    [INVITATIONS_OPEN_KIND]: openInvitations(),
  },
  daily: [
    // The delivery for the ones held until HQ opens, when none is booked. After
    // starting a term, which comes before everything else.
    { order: 7, task: ({ db, qstash }) => bookHeldInvitations(db, qstash) },
  ],
} satisfies Work;
