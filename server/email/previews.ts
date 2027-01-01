import type { EventLocation } from "../db/schema.ts";
import { FIRST_NAME } from "../../lib/group-email.ts";
import { composeMessage as backupOverdueMessage } from "../backups.ts";
import {
  changedEmail,
  confirmEmail,
  invitationMovedEmail,
  noticeEmail,
} from "../email-change.ts";
import { alertMessage } from "../meter-alerts.ts";
import { notificationEmail } from "../notifications/email.ts";
import { notice } from "../notifications/event-changed.ts";
import { eventCancelledEmail } from "./event-cancelled.ts";
import { googleCalendarEmail } from "./google-calendar.ts";
import { googleSignInEmail } from "./google-sign-in.ts";
import { groupEmailCopy } from "./group-email.ts";
import { inviteEmail } from "./invite.ts";
import { wordsOf } from "./message-unread.ts";
import { passwordChangedEmail } from "./password-changed.ts";
import { officerResetEmail, resetEmail } from "./password-reset.ts";
import { renderEmail, type Email } from "./send.ts";
import { systemAdminLinkMessage } from "./system-admin-link.ts";
import { systemAdminSignInMessage } from "./system-admin-sign-in.ts";
import { twoStepCodeEmail } from "./two-step-code.ts";
import { twoStepResetEmail } from "./two-step-reset.ts";
import { weeklyEventsEmail } from "./weekly-events.ts";

// What each email the app sends looks like, for the system admin's Email
// templates page. Every preview runs the same code that builds the email it
// sends, on made-up sample data, and goes through the same template. A preview
// only builds text: nothing here sends, queues or looks anything up.

export type EmailPreview = {
  /** Used in the page's address. */
  kind: string;
  name: string;
  /** When the app sends it. */
  when: string;
  /** The repo file that builds it, for the "View source on GitHub" link. */
  source: string;
  build: () => { subject: string; html: string };
};

const CHAPTER = { name: "Sample Chapter", appName: "Sample Chapter App" };
const APP = CHAPTER.appName;
const TIME_ZONE = "America/Los_Angeles";
const MEMBER = {
  name: "Jordan Lee",
  firstName: "Jordan",
  address: "jordan.lee@example.com",
};
const OFFICER = "Priya Raman";
const SYSTEM_ADMIN_ADDRESS = "admin@example.com";
const WHEN = "Mon, Mar 4 at 7:30 PM";
const LINK = "https://app.example.com/open/sample-link";
const UNSUBSCRIBE = {
  url: "https://app.example.com/unsubscribe/sample",
  oneClickUrl: "https://app.example.com/unsubscribe/sample/one-click",
};

const preview = (email: Email) => renderEmail(CHAPTER, email);

const day = (iso: string) => new Date(iso);
const PLACE: EventLocation[] = [
  { text: "Student Union, Room 204", note: null },
];
const SAMPLE_EVENT = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Chapter meeting",
  startsAt: day("2030-03-05T02:30:00Z"),
  endsAt: day("2030-03-05T04:00:00Z"),
  allDay: false,
  locations: PLACE,
};

export const EMAIL_PREVIEWS: EmailPreview[] = [
  {
    kind: "invitation",
    name: "Invitation",
    when: "When an officer invites someone to join the app",
    source: "server/email/invite.ts",
    build: () =>
      preview(
        inviteEmail({
          app: APP,
          chapter: CHAPTER.name,
          inviter: OFFICER,
          to: { name: MEMBER.name, address: MEMBER.address },
          url: LINK,
          until: "Fri, Mar 19",
        }),
      ),
  },
  {
    kind: "password-reset",
    name: "Password reset",
    when: "When someone asks to reset their password",
    source: "server/email/password-reset.ts",
    build: () =>
      preview(
        resetEmail({
          app: APP,
          firstName: MEMBER.firstName,
          address: MEMBER.address,
          url: LINK,
        }),
      ),
  },
  {
    kind: "password-reset-by-officer",
    name: "Password reset by an officer",
    when: "When an officer resets a member's password",
    source: "server/email/password-reset.ts",
    build: () =>
      preview(
        officerResetEmail({
          app: APP,
          firstName: MEMBER.firstName,
          address: MEMBER.address,
          url: LINK,
          officer: OFFICER,
          hadPassword: true,
          googleEnded: false,
        }),
      ),
  },
  {
    kind: "password-changed",
    name: "Password changed",
    when: "When a password is set or changed on an account",
    source: "server/email/password-changed.ts",
    build: () =>
      preview(
        passwordChangedEmail({
          app: APP,
          when: WHEN,
          address: MEMBER.address,
          member: { name: MEMBER.name, firstName: MEMBER.firstName },
          first: false,
          googleEnded: false,
          calendarEnded: false,
        }),
      ),
  },
  {
    kind: "sign-in-code",
    name: "Sign-in code",
    when: "When someone signs in with a code sent by email",
    source: "server/email/two-step-code.ts",
    build: () =>
      preview(
        twoStepCodeEmail({ app: APP, address: MEMBER.address, code: "123456" }),
      ),
  },
  {
    kind: "two-step-reset",
    name: "Two-step sign-in reset",
    when: "When an officer or system admin resets someone's two-step sign-in",
    source: "server/email/two-step-reset.ts",
    build: () =>
      preview(
        twoStepResetEmail({
          app: APP,
          when: WHEN,
          address: MEMBER.address,
          name: MEMBER.name,
          firstName: MEMBER.firstName,
          by: OFFICER,
        }),
      ),
  },
  {
    kind: "google-sign-in",
    name: "Google sign-in connected",
    when: "When Google sign-in is connected to or disconnected from an account",
    source: "server/email/google-sign-in.ts",
    build: () =>
      preview(
        googleSignInEmail({
          app: APP,
          when: WHEN,
          address: MEMBER.address,
          name: MEMBER.name,
          firstName: MEMBER.firstName,
          connected: true,
        }),
      ),
  },
  {
    kind: "google-calendar",
    name: "Google Calendar connected",
    when: "When a member connects a Google Calendar to their account",
    source: "server/email/google-calendar.ts",
    build: () =>
      preview(
        googleCalendarEmail({
          app: APP,
          when: WHEN,
          address: MEMBER.address,
          name: MEMBER.name,
          firstName: MEMBER.firstName,
          googleAccount: "jordan.lee@example.com",
          adding: true,
        }),
      ),
  },
  {
    kind: "email-change-confirm",
    name: "Confirm a new sign-in email",
    when: "When a sign-in email is changed, to the new address",
    source: "server/email-change.ts",
    build: () =>
      preview(
        confirmEmail({
          app: APP,
          name: MEMBER.name,
          firstName: MEMBER.firstName,
          address: "jordan.new@example.com",
          current: MEMBER.address,
          officer: OFFICER,
          googleEnds: true,
          until: "Fri, Mar 19",
          url: LINK,
        }),
      ),
  },
  {
    kind: "email-change-notice",
    name: "Sign-in email is changing",
    when: "When a change of sign-in email is asked for, to the old address",
    source: "server/email-change.ts",
    build: () =>
      preview(
        noticeEmail({
          app: APP,
          name: MEMBER.name,
          firstName: MEMBER.firstName,
          address: MEMBER.address,
          officer: OFFICER,
          newEmail: "jordan.new@example.com",
        }),
      ),
  },
  {
    kind: "email-changed",
    name: "Sign-in email changed",
    when: "When a change of sign-in email is confirmed, to the old address",
    source: "server/email-change.ts",
    build: () =>
      preview(
        changedEmail({
          app: APP,
          name: MEMBER.name,
          firstName: MEMBER.firstName,
          address: MEMBER.address,
          newEmail: "jordan.new@example.com",
        }),
      ),
  },
  {
    kind: "invitation-moved",
    name: "Invitation moved",
    when: "When an officer changes the address an invitation goes to, to the old address",
    source: "server/email-change.ts",
    build: () =>
      preview(
        invitationMovedEmail({
          app: APP,
          name: MEMBER.name,
          firstName: MEMBER.firstName,
          address: MEMBER.address,
          officer: OFFICER,
          newAddress: "jordan.new@example.com",
        }),
      ),
  },
  {
    kind: "system-admin-link",
    name: "System admin link",
    when: "When a system admin confirms a new email or asks to reset their password",
    source: "server/email/system-admin-link.ts",
    build: () =>
      preview(
        systemAdminLinkMessage(
          {
            what: "email",
            firstName: MEMBER.firstName,
            to: SYSTEM_ADMIN_ADDRESS,
            url: LINK,
          },
          APP,
        ),
      ),
  },
  {
    kind: "system-admin-sign-in",
    name: "System admin sign-in change",
    when: "When another system admin changes a system admin's sign-in, or adds, resets or removes one",
    source: "server/email/system-admin-sign-in.ts",
    build: () =>
      preview(
        systemAdminSignInMessage(
          {
            news: "reset",
            firstName: MEMBER.firstName,
            by: "Sam Rivera",
            about: null,
            to: SYSTEM_ADMIN_ADDRESS,
          },
          APP,
          WHEN,
        ),
      ),
  },
  {
    kind: "group-email",
    name: "Group email",
    when: "When an officer sends an email to a group of members",
    source: "server/email/group-email.ts",
    build: () =>
      preview(
        groupEmailCopy({
          to: {
            name: MEMBER.name,
            address: MEMBER.address,
            firstName: MEMBER.firstName,
          },
          subject: "Service project this Saturday",
          body: `<p>Hi ${FIRST_NAME},</p><p>We meet at 9:00 AM on Saturday to set up for the food drive. Bring water and a friend.</p>`,
          sender: {
            name: OFFICER,
            firstName: "Priya",
            email: "priya.raman@example.com",
          },
          audience: "all members",
          app: APP,
        }),
      ),
  },
  {
    kind: "event-cancelled",
    name: "Event cancelled",
    when: "When an event someone signed up for is cancelled",
    source: "server/email/event-cancelled.ts",
    build: () =>
      preview(
        eventCancelledEmail({
          to: { name: MEMBER.name, address: MEMBER.address },
          dates: [
            {
              id: SAMPLE_EVENT.id,
              title: SAMPLE_EVENT.title,
              startsAt: SAMPLE_EVENT.startsAt,
              allDay: false,
            },
          ],
          timeZone: TIME_ZONE,
          cancelledBy: OFFICER,
          message: "The room is booked. We'll pick a new date soon.",
        }),
      ),
  },
  {
    kind: "event-moved",
    name: "Event moved",
    when: "When the time or place of an event someone signed up for changes",
    source: "server/notifications/event-changed.ts",
    build: () => {
      const told = notice(
        SAMPLE_EVENT.title,
        SAMPLE_EVENT,
        { eventId: SAMPLE_EVENT.id, time: true, place: true },
        TIME_ZONE,
      );
      return preview(
        notificationEmail({
          memberId: SAMPLE_EVENT.id,
          kind: "event-moved",
          to: { name: MEMBER.name, address: MEMBER.address },
          subject: told.subject,
          parts: told.text,
          path: "/notifications",
          app: APP,
          unsubscribe: UNSUBSCRIBE,
        }),
      );
    },
  },
  {
    kind: "notification",
    name: "Notification",
    when: "When a notification a member turned email on for is sent",
    source: "server/notifications/email.ts",
    build: () =>
      preview(
        notificationEmail({
          memberId: SAMPLE_EVENT.id,
          kind: "event-reminder",
          to: { name: MEMBER.name, address: MEMBER.address },
          subject: "Chapter meeting starts soon",
          parts: [
            { text: "Chapter meeting", bold: true },
            { text: " starts in one hour." },
          ],
          details: ["Mon, Mar 4 · 7:30 PM", "Student Union, Room 204"],
          path: "/notifications",
          app: APP,
          unsubscribe: UNSUBSCRIBE,
        }),
      ),
  },
  {
    kind: "weekly-events",
    name: "This week's events",
    when: "Once a week, to members who turned it on",
    source: "server/email/weekly-events.ts",
    build: () =>
      preview(
        weeklyEventsEmail({
          to: { name: MEMBER.name, address: MEMBER.address },
          lines: [
            {
              text: "Signed up · Mon, Mar 4 · 7:30 PM · Chapter meeting",
              url: "https://app.example.com/events/sample-1",
            },
            {
              text: "Sat, Mar 9 · 9:00 AM · Food drive · 6 spots left",
              url: "https://app.example.com/events/sample-2",
            },
          ],
          unsubscribe: UNSUBSCRIBE,
        }),
      ),
  },
  {
    kind: "message-unread",
    name: "Unread messages",
    when: "Daily, to members who turned it on and have messages they haven't opened",
    source: "server/email/message-unread.ts",
    build: () =>
      preview({
        kind: "message-unread",
        to: { name: MEMBER.name, address: MEMBER.address },
        ...wordsOf(["Priya Raman", "Sam Rivera"], APP),
        unsubscribe: UNSUBSCRIBE,
      }),
  },
  {
    kind: "usage-alert",
    name: "Usage alert",
    when: "When a service's usage gets close to its limit",
    source: "server/meter-alerts.ts",
    build: () =>
      preview({
        kind: "usage-alert",
        to: { address: SYSTEM_ADMIN_ADDRESS },
        ...alertMessage(APP, "emails at 80%", [
          "Emails are at 80% of the daily limit: 400 of 500.",
        ]),
      }),
  },
  {
    kind: "backup-overdue",
    name: "Backup overdue",
    when: "When the nightly database backup is more than 48 hours old",
    source: "server/backups.ts",
    build: () =>
      preview({
        kind: "backup-overdue-email",
        to: { address: SYSTEM_ADMIN_ADDRESS },
        ...backupOverdueMessage(APP, day("2030-02-26T10:17:00Z"), TIME_ZONE),
      }),
  },
];
