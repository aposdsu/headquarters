import type { Area } from "../line.ts";
import type { World } from "../world.ts";

// A member's own things: their notifications, view, devices, uploads and account.

const id = "20000000-0000-4000-8000-000000000001";
const notification = (w: World) =>
  w.db.insert(w.tables.notifications).values({
    id,
    key: "made-up",
    memberId: w.people.plain,
    category: "events",
    kind: "event-reminder",
    icon: "bell",
    parts: [{ text: "Tomorrow" }],
    href: "/events",
    actions: ["decline-spot"],
  });
const upload = async (w: World) => {
  w.r2.put("profile-photo/made-up", new Uint8Array(1));
  await w.db.insert(w.tables.storedFiles).values({
    id,
    key: "profile-photo/made-up",
    bucket: "hq-test-private",
    kind: "profile-photo",
    size: 1,
    contentType: "image/webp",
    uploadedBy: w.people.plain,
    belongsToType: "member",
    belongsToId: w.people.plain,
  });
};
const PASSWORD = "a made-up password";
const hasPassword = async (w: World) => {
  const { hashPassword } = await import("better-auth/crypto");
  const userId = w.accountOf.get(w.people.plain)!;
  await w.db.insert(w.tables.signInMethods).values({
    id: "made-up",
    userId,
    accountId: userId,
    providerId: "credential",
    password: await hashPassword(PASSWORD),
    createdAt: w.hours(-1),
    updatedAt: w.hours(-1),
  });
};
const isOk = (answer: unknown) => !!(answer as { ok?: boolean } | null)?.ok;

// A sign-in email change an officer asked for, waiting for its link.
const officer = "only:force-a-password-reset" as const;
const resendFor = (target: (w: World) => string) => ({
  as: officer,
  input: (w: World) => ({ memberId: target(w) }),
  given: (w: World) =>
    w.db.insert(w.tables.verifications).values({
      id: crypto.randomUUID(),
      identifier: `email-change:${target(w)}`,
      value: JSON.stringify({
        email: "new@example.test",
        tokenHash: w.sha256("made-up-token"),
        requestedByMemberId: w.only["force-a-password-reset"],
        sentAt: w.hours(-1).toISOString(),
      }),
      expiresAt: w.hours(24),
    }),
});

export default {
  "email-change.resendEmailChange": {
    who: "for someone else, but not a change an officer asked for if that member can change permissions",
    allowed: [resendFor((w) => w.people.plain)],
    refused: [resendFor((w) => w.people.admin)],
  },
  "/settings/account/actions.connectGoogleSignIn": {
    who: "the member themself, while they have a password",
    given: (w) => hasPassword(w),
    allowed: ["plain"],
    refused: ["other"],
    saysYes: isOk,
  },
  "/settings/account/password/actions.setFirstPassword": {
    who: "the member themself, while they have none",
    realSession: true,
    input: () => "a made-up password",
    allowed: ["plain"],
    refused: [{ as: "plain", given: (w) => hasPassword(w) }],
    saysYes: isOk,
  },
  "/settings/google-calendar/actions.connectGoogleCalendar": {
    who: "everyone",
    realSession: true,
    allowed: [
      {
        as: "plain",
        given: async () => {
          process.env.GOOGLE_MEMBERS_CLIENT_ID = "made-up";
          process.env.GOOGLE_MEMBERS_CLIENT_SECRET = "made-up";
        },
      },
    ],
    refused: ["signed-out"],
    saysYes: (answer) =>
      (answer as Response).headers
        .get("location")!
        .startsWith("https://accounts.google.com/"),
  },
  "/_shell/sign-out-action.signOutAction": {
    who: "no sign-in",
    allowed: ["signed-out", "plain"],
  },
  "/_shell/sign-out-action.systemSignOutAction": {
    who: "no sign-in",
    allowed: ["signed-out", "plain"],
  },
  "announcements.closeBanner": { who: "everyone" },
  "announcements.markPopupsSeen": { who: "everyone" },
  "bugs.bugReportStatus": { who: "everyone" },
  "bugs.reportBug": { who: "everyone", add: { path: "/" } },
  "files.uploadLink": {
    who: "everyone",
    input: (w) => ({
      kind: "profile-photo",
      contentType: "image/webp",
      size: 1,
      belongsToType: "member",
      belongsToId: w.people.plain,
    }),
    call: async (w, asker, input) =>
      (await import("@/server/actions/files.ts")).requestUpload(
        w.db,
        asker,
        input,
      ),
  },
  "files.discardUpload": {
    who: "the member who uploaded it",
    given: upload,
    input: () => ({ fileId: id }),
    allowed: ["plain"],
    refused: ["other", "admin"],
  },
  "files.confirmUpload": {
    who: "the member who uploaded it",
    given: upload,
    input: () => ({ fileId: id }),
    allowed: ["plain"],
    refused: ["other", "admin"],
  },
  "google-calendar.setGoogleCalendarShown": { who: "everyone" },
  "google-calendar.setGoogleCalendarBusy": { who: "everyone" },
  "google-calendar.disconnectGoogleCalendar": { who: "everyone" },
  "google-calendar.setAddSignedUpEvents": { who: "everyone" },
  "google-calendar.addSignedUpEvents": { who: "everyone" },
  "google-calendar.addEventToGoogleCalendar": {
    who: "the member themself, for an event they're signed up for",
    given: (w) =>
      w.db.insert(w.tables.signInMethods).values({
        id: "made-up",
        userId: w.accountOf.get(w.people.goer)!,
        accountId: "made-up",
        providerId: "google-calendar",
        scope: "https://www.googleapis.com/auth/calendar.events.owned",
        createdAt: w.hours(-1),
        updatedAt: w.hours(-1),
      }),
    input: (w) => ({ id: w.events.coming }),
    allowed: ["goer"],
    refused: [
      "plain",
      { as: "goer", input: (w) => ({ id: w.events.otherComing }) },
    ],
  },
  "google-sign-in.disconnectGoogleSignIn": { who: "everyone" },
  "notification-settings.setNotificationChoice": {
    who: "everyone",
    input: () => ({ kind: "event-reminder", channel: "email", on: true }),
  },
  "notifications.markNotificationsRead": {
    who: "the member they were sent to",
    given: notification,
    input: () => ({ ids: [id] }),
    allowed: ["plain"],
    refused: ["other", "admin"],
    // Someone else's are left alone, and nothing says so.
    saysYes: (answer) =>
      (answer as { data?: { marked: number } }).data?.marked === 1,
  },
  "notifications.actOnNotification": {
    who: "the member it was sent to",
    given: notification,
    input: () => ({ id, action: "decline-spot" }),
    allowed: ["plain"],
    refused: ["other", "admin"],
  },
  "notifications.openNotification": {
    who: "the member it was sent to",
    given: notification,
    input: () => ({ id }),
    allowed: ["plain"],
    refused: ["other", "admin"],
  },
  "GET /notifications/open/[id]": {
    who: "the member it was sent to",
    given: notification,
    input: () => ({ params: { id } }),
    allowed: ["plain"],
    refused: ["other", "admin"],
    saysYes: (answer) =>
      new URL((answer as Response).headers.get("location")!, "http://localhost")
        .pathname === "/events",
  },
  "officer-table.saveOfficerTableView": { who: "everyone" },
  "onboarding.acceptInvitation": {
    who: "the member the invitation was sent to, through its link",
    given: async (w) => {
      await w.db
        .update(w.tables.members)
        .set({ accountId: null, email: "invited@example.test" })
        .where(w.is(w.tables.members.id, w.people.plain));
      await w.db.insert(w.tables.invitations).values({
        memberId: w.people.plain,
        tokenHash: w.sha256("made-up-token"),
        sentAt: w.hours(-1),
        expiresAt: w.hours(24),
      });
    },
    input: () => ({ token: "made-up-token", password: "a made-up password" }),
    allowed: ["plain"],
    refused: ["other", "admin"],
  },
  "onboarding.saveAboutYou": {
    who: "everyone",
    input: () => ({
      firstName: "Pat",
      lastName: "Test",
      middleName: "",
      preferredFirstName: "",
      pronouns: "",
    }),
  },
  "onboarding.saveContact": {
    who: "everyone",
    add: { phone: "(415) 555-0100" },
  },
  "onboarding.saveDetails": { who: "everyone" },
  "POST /api/events/sidebars": {
    who: "everyone",
    input: () => ({
      body: { filtersHidden: false, filtersWidth: 296, summaryWidth: 296 },
    }),
    allowed: ["plain"],
  },
  "POST /api/events/view": {
    who: "everyone",
    input: () => ({ body: { screen: "large", view: "month" } }),
    allowed: ["plain"],
  },
  "preferences.savePreference": {
    who: "everyone",
    input: () => ({
      name: "messages",
      value: {
        showSeen: true,
        showOnline: true,
        showBar: true,
        joinEventChats: false,
      },
    }),
  },
  "privacy.setRecordMyVisits": { who: "everyone" },
  "push.subscribePush": {
    who: "everyone",
    input: () => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/made-up",
      keys: { p256dh: "a".repeat(87), auth: "a".repeat(22) },
    }),
  },
  "push.unsubscribePush": { who: "everyone" },
  "progress.sortOwnProgress": { who: "everyone" },
  "email-change.request": {
    who: "the member themself, with their password",
    given: (w) => hasPassword(w),
    input: () => ({ email: "new@example.test", password: PASSWORD }),
    call: async (w, asker, input) =>
      (await import("@/server/actions/email-change.ts")).requestEmailChange(
        w.db,
        asker,
        input,
      ),
    allowed: ["plain"],
    refused: [
      "other",
      {
        as: "plain",
        input: () => ({ email: "new@example.test", password: "wrong" }),
      },
    ],
    saysYes: isOk,
  },
  "email-change.confirm": {
    who: "whoever opens the link in the email, for its member; no sign-in",
    given: (w) =>
      w.db.insert(w.tables.verifications).values({
        id,
        identifier: `email-change:${w.people.plain}`,
        value: JSON.stringify({
          email: "new@example.test",
          tokenHash: w.sha256("made-up-token"),
          requestedByMemberId: w.people.plain,
          sentAt: w.hours(-1).toISOString(),
        }),
        expiresAt: w.hours(24),
      }),
    input: () => "made-up-token",
    call: async (w, _asker, input) =>
      (await import("@/server/actions/email-change.ts")).confirmEmailChange(
        w.db,
        input as string,
      ),
    allowed: ["signed-out"],
    refused: [{ as: "plain", input: () => "another-token" }],
    saysYes: isOk,
  },
} satisfies Area;
