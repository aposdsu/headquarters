import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  calendarEditors,
  calendars,
  eventChairs,
  events,
  grants,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import type { Permission } from "../../server/permissions/list.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  DAY,
  makeMember,
  note,
  openNotifications,
  row,
  type Member,
} from "./notifications-helpers";
import { tag, THIS_TERM } from "./roster-helpers";
import { letMemberSuggest } from "./suggester-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// Settings, then Notifications (/settings/notifications): one table with a
// Push and an Email checkbox for each kind, each named "<kind>, Push" or
// "<kind>, Email" and saved as it changes. The unsubscribe page is in
// notifications-unsubscribe.spec.ts, the rules behind the choices in
// notifications.test.ts. Each test makes its own member.

needsDatabase();

const PAGE = "/settings/notifications";

type Kind = [label: string, push: boolean, email: boolean];

const MOVED: Kind = [
  "An event you signed up for is moved or changed",
  true,
  true,
];
const CANCELLED: Kind = ["An event you signed up for is cancelled", true, true];
const DELETED: Kind = ["An event you signed up for is deleted", true, true];
const CREDIT: Kind = ["Attendance or credit changes", false, false];
const DUES: Kind = ["Dues are coming due, or a late fee is added", true, true];

/** What every member is listed, in the table's order. */
const EVERYONE: Kind[] = [
  MOVED,
  CANCELLED,
  DELETED,
  ["Your sign-up is confirmed, or a spot opens for you", true, false],
  ["An event you signed up for is coming up", true, true],
  CREDIT,
  ["You're falling behind on a requirement", true, true],
  ["A task is added for you", true, false],
  ["A task is coming due or is overdue", true, true],
  ["A form you sent is approved or sent back", true, false],
  DUES,
  ["A store order is marked paid", false, true],
  ["An announcement is posted", false, false],
  ["Meeting minutes are posted or updated", false, false],
  ["A file is added to shared files", false, false],
];

// What only some members can receive.
const SUGGESTION: Kind = [
  "An event you suggested is approved or declined",
  true,
  true,
];
const FILE_BROKEN: Kind = ["A file you shared stopped opening", true, true];
const TO_CLOSE: Kind = ["An event is waiting for you to close it", true, false];
const FORM: Kind = ["A form is waiting for your approval", true, false];
const SUGGESTED: Kind = ["An event is suggested", true, false];
const NEW_TERM: Kind = ["A new term needs you", true, true];
// For admins and the executive board, whatever permissions anyone is given.
const REPORTED: Kind = ["A member reports a message", true, true];
const GATED = [
  SUGGESTION,
  FILE_BROKEN,
  TO_CLOSE,
  FORM,
  SUGGESTED,
  NEW_TERM,
  REPORTED,
];
const OFFICERS = [TO_CLOSE, FORM, SUGGESTED];

const GROUPS = [
  "Events",
  "Progress",
  "Tasks and forms",
  "Money",
  "Chapter news",
];

const box = (page: Page, [label]: Kind, channel: "Push" | "Email") =>
  page.getByRole("checkbox", { name: `${label}, ${channel}`, exact: true });

/** A group's heading row in the table. */
const group = (page: Page, name: string) =>
  page.getByRole("table").getByText(name, { exact: true });

async function open(page: Page, address = PAGE) {
  await page.goto(address);
  await expect(box(page, MOVED, "Push")).toBeVisible();
}

/**
 * Opens the page again from the top. A reload keeps the scroll position, and a
 * row left partly under the sticky header and app bar when the page loads has
 * checkboxes the accessibility check measures as too small.
 */
async function reopen(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await open(page);
}

async function choices(member: Member) {
  const { loadChoices } =
    await import("../../server/notifications/preferences.ts");
  return loadChoices(getDb(), member.memberId);
}

/** Gives the member these permissions and nothing else, this term. */
async function grant(member: Member, permissions: Permission[]) {
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Notify ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.memberId });
}

test("Confirm notification settings list every kind with Push and Email starting at their defaults, none locked, and say all notifications appear in the app", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await grant(m, [
    "manage-shared-files",
    "approve-form-answers",
    "change-chapter-settings",
  ]);
  // Someone who edits every calendar never suggests, so this member edits one
  // calendar and suggests on another.
  const [edited, suggested] = await getDb()
    .insert(calendars)
    .values([
      { name: `Edited ${tag()}`, color: "blue" },
      { name: `Suggested ${tag()}`, color: "green" },
    ])
    .returning({ id: calendars.id });
  await getDb()
    .insert(calendarEditors)
    .values({ calendarId: edited!.id, memberId: m.memberId });
  await letMemberSuggest(m.memberId, [suggested!.id]);
  await signIn(context, m.email);
  await open(page);

  await expect(
    page.getByRole("heading", { name: "Notifications", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /All notifications appear in the app\. Choose where else to get them\./,
    ),
  ).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(1);
  for (const name of ["Push", "Email"])
    await expect(
      page.getByRole("columnheader", { name, exact: true }),
    ).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /in app/i })).toHaveCount(
    0,
  );
  for (const name of [...GROUPS, "For officers"])
    await expect(group(page, name)).toBeVisible();

  // A new term's kind is only listed while terms are started with a review.
  const termReview = switchOn("start-a-term");
  const gated = GATED.filter(
    (kind) => kind !== REPORTED && (kind !== NEW_TERM || termReview),
  );
  if (!termReview) await expect(box(page, NEW_TERM, "Push")).toHaveCount(0);
  for (const kind of [...EVERYONE, ...gated]) {
    const [label, push, email] = kind;
    for (const [channel, on] of [
      ["Push", push],
      ["Email", email],
    ] as const) {
      await expect(box(page, kind, channel), label).toBeChecked({
        checked: on,
      });
      await expect(box(page, kind, channel), label).toBeEnabled();
    }
  }
  await expect(
    page.getByText("Approved, rejected, added or removed"),
  ).toBeVisible();
  await expect(
    page.getByText(/Urgent banners? always comes? as push\./),
  ).toBeVisible();
  await shot(page, info, "notification-settings-every-kind");
});

test("Confirm notification settings list the blog's kinds exactly when the blog is on", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  await signIn(context, member.email);
  await open(page);

  for (const label of [
    "A blog post is published",
    "Your blog post is published or sent back",
  ]) {
    for (const channel of ["Push", "Email"] as const) {
      await expect(
        box(page, [label, false, false], channel),
        `${label}, ${channel}`,
      ).toHaveCount(switchOn("blog") ? 1 : 0);
    }
  }
});

test("Confirm An event you signed up for is deleted is in the Events group with push and email on", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await open(page);

  await expect(box(page, DELETED, "Push")).toBeChecked();
  await expect(box(page, DELETED, "Email")).toBeChecked();
  const top = async (y: ReturnType<typeof box>) => (await y.boundingBox())!.y;
  const deleted = await top(box(page, DELETED, "Push"));
  expect(deleted).toBeGreaterThan(await top(group(page, "Events")));
  expect(deleted).toBeLessThan(await top(group(page, "Progress")));
  await shot(page, info, "event-deleted-in-events");
});

// The Sunday email of the coming week's events: email only, so its Push column
// holds a dash instead of a checkbox.
const WEEKLY = "This week's events";
const weeklyEmail = (page: Page) =>
  page.getByRole("checkbox", { name: `${WEEKLY}, Email`, exact: true });

test("Confirm This week's events is the last row of Events, email only and on to start, with its second line", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await open(page);

  await expect(
    page.getByText(
      "Every Sunday at 6:00 PM, your events in the coming week and others you can sign up for.",
    ),
  ).toBeVisible();
  await expect(weeklyEmail(page)).toBeChecked();
  await expect(weeklyEmail(page)).toBeEnabled();
  await expect(
    page.getByRole("checkbox", { name: `${WEEKLY}, Push`, exact: true }),
  ).toHaveCount(0);

  const top = async (y: ReturnType<typeof box>) => (await y.boundingBox())!.y;
  const weekly = await top(weeklyEmail(page));
  expect(weekly).toBeGreaterThan(await top(box(page, DELETED, "Push")));
  expect(weekly).toBeGreaterThan(
    await top(
      box(
        page,
        ["Your sign-up is confirmed, or a spot opens for you", true, false],
        "Push",
      ),
    ),
  );
  expect(weekly).toBeLessThan(await top(group(page, "Progress")));
  expect((await choices(m))["weekly-events"]).toEqual({
    push: false,
    email: true,
  });
  await shot(page, info, "this-weeks-events-row");
});

test("Confirm turning This week's events off is saved and stays off after a reload", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await open(page);

  await click(weeklyEmail(page));
  await expect(weeklyEmail(page)).not.toBeChecked();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect
    .poll(async () => (await choices(m))["weekly-events"])
    .toEqual({ push: false, email: false });

  await reopen(page);
  await expect(weeklyEmail(page)).not.toBeChecked();
  await expect(box(page, MOVED, "Email")).toBeChecked();

  await click(weeklyEmail(page));
  await expect(weeklyEmail(page)).toBeChecked();
  await expect
    .poll(async () => (await choices(m))["weekly-events"])
    .toEqual({ push: false, email: true });
});

test("Confirm push and email can be turned off for cancellations and money and on for others, it is saved, and the notification still shows in the app with no email", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await open(page);

  for (const kind of [CANCELLED, DELETED, DUES])
    for (const channel of ["Push", "Email"] as const) {
      await click(box(page, kind, channel));
      await expect(box(page, kind, channel)).not.toBeChecked();
    }
  await click(box(page, CREDIT, "Email"));
  await expect(box(page, CREDIT, "Email")).toBeChecked();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  const off = { push: false, email: false };
  await expect
    .poll(async () => {
      const c = await choices(m);
      return [c["event-cancelled"], c["event-deleted"], c["dues"], c["credit"]];
    })
    .toEqual([off, off, off, { push: false, email: true }]);

  await reopen(page);
  for (const kind of [CANCELLED, DELETED, DUES]) {
    await expect(box(page, kind, "Push")).not.toBeChecked();
    await expect(box(page, kind, "Email")).not.toBeChecked();
  }
  await expect(box(page, CREDIT, "Email")).toBeChecked();
  await expect(box(page, MOVED, "Push")).toBeChecked();
  await expect(box(page, MOVED, "Email")).toBeChecked();
  await shot(page, info, "cancellations-and-money-off");

  const ids: string[] = [];
  for (const [kind, text] of [
    ["event-cancelled", "Beach cleanup is cancelled."],
    ["late-fee", "A late fee was added."],
  ] as const)
    ids.push(await note(m, { kind, text, email: { subject: text } }));
  await openNotifications(page);
  await expect(row(page, "Beach cleanup is cancelled.")).toBeVisible();
  await expect(row(page, "A late fee was added.")).toBeVisible();
  const { rows } = await getDb().$client.query(
    "select key from outbox where key = any($1::text[])",
    [ids.map((id) => `notification-email:${id}`)],
  );
  expect(rows, "no email is queued").toEqual([]);
});

test("Confirm a choice that can't be saved goes back, with a message saying to try again", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await open(page);
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );

  await click(box(page, CANCELLED, "Email"));
  await expect(page.getByText("Couldn't save. Try again.")).toBeVisible();
  await expect(box(page, CANCELLED, "Email")).toBeChecked();
  await shot(page, info, "choice-not-saved");
  expect((await choices(m))["event-cancelled"].email).toBe(true);
});

// --- kinds only some members can receive ----------------------------------------

/** Makes a future event the member organises or chairs, and returns how to remove it. */
async function eventFor(member: Member, as: "organiser" | "chair") {
  const db = getDb();
  const startsAt = new Date(Date.now() + 7 * DAY);
  const [event] = await db
    .insert(events)
    .values({
      title: `Settings ${tag()}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + DAY / 24),
      organiserMemberId: as === "organiser" ? member.memberId : null,
    })
    .returning({ id: events.id });
  if (as === "chair")
    await db
      .insert(eventChairs)
      .values({ eventId: event!.id, memberId: member.memberId });
  return async () => {
    await db.delete(events).where(eq(events.id, event!.id));
  };
}

type Who = {
  who: string;
  permissions?: Permission[];
  suggests?: true;
  event?: "organiser" | "chair";
  listed: Kind[];
};

const ACCESS: Who[] = [
  { who: "a member with no permissions", listed: [] },
  {
    who: "a member who can close events",
    permissions: ["close-events"],
    listed: [TO_CLOSE],
  },
  {
    who: "a member who can create events",
    permissions: ["edit-all-calendars"],
    listed: [TO_CLOSE, SUGGESTED],
  },
  {
    who: "a member who can approve form answers",
    permissions: ["approve-form-answers"],
    listed: [FORM],
  },
  {
    who: "a member who can suggest events",
    suggests: true,
    listed: [SUGGESTION],
  },
  {
    who: "a member who can manage shared files",
    permissions: ["manage-shared-files"],
    listed: [FILE_BROKEN],
  },
  { who: "an event's organiser", event: "organiser", listed: [TO_CLOSE] },
  { who: "an event's chair", event: "chair", listed: [TO_CLOSE] },
];

for (const { who, permissions, suggests, event, listed } of ACCESS) {
  test(`Confirm ${who} is listed only the kinds they can receive`, async ({
    context,
    page,
  }, info) => {
    const m = await makeMember();
    if (permissions) await grant(m, permissions);
    if (suggests) {
      const [calendar] = await getDb()
        .insert(calendars)
        .values({ name: `Suggested ${tag()}`, color: "blue" })
        .returning({ id: calendars.id });
      await letMemberSuggest(m.memberId, [calendar!.id]);
    }
    const remove = event ? await eventFor(m, event) : undefined;
    try {
      await signIn(context, m.email);
      await open(page);

      for (const kind of [...EVERYONE, ...listed]) {
        await expect(box(page, kind, "Push"), kind[0]).toBeVisible();
        await expect(box(page, kind, "Email"), kind[0]).toBeVisible();
      }
      for (const kind of GATED.filter((k) => !listed.includes(k)))
        for (const channel of ["Push", "Email"] as const)
          await expect(box(page, kind, channel), kind[0]).toHaveCount(0);
      await expect(group(page, "For officers")).toHaveCount(
        listed.some((k) => OFFICERS.includes(k)) ? 1 : 0,
      );
      await shot(page, info, `kinds-for-${who.replaceAll(/\W+/g, "-")}`);
    } finally {
      await remove?.();
    }
  });
}

// --- getting there ---------------------------------------------------------------

test("Confirm an address naming a kind of notification scrolls to that kind's row", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  await grant(m, ["manage-shared-files", "edit-all-calendars"]);
  await signIn(context, m.email);
  await open(page);
  await expect(box(page, FILE_BROKEN, "Email")).not.toBeInViewport();

  await open(page, `${PAGE}?kind=file-stopped-opening`);
  await expect(box(page, FILE_BROKEN, "Email")).toBeInViewport();
});

test("Confirm the notifications page's Notification settings opens the settings, and Settings lists Notifications and Privacy under You", async ({
  context,
  page,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await openNotifications(page);
  await click(page.getByRole("link", { name: "Notification settings" }));
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(box(page, MOVED, "Push")).toBeVisible();

  await page.goto("/settings");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "You", exact: true }),
  ).toBeVisible();
  const y = async (name: RegExp) => {
    const link = main.getByRole("link", { name });
    await expect(link).toBeVisible();
    return (await link.boundingBox())!.y;
  };
  const account = await y(/^Account/);
  const notifications = await y(/^Notifications/);
  const privacy = await y(/^Privacy(?! notice)/);
  expect(notifications).toBeGreaterThan(account);
  expect(privacy).toBeGreaterThan(notifications);
  await shot(page, info, "settings-groups");

  const link = main.getByRole("link", { name: /^Notifications/ });
  await click(link);
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  if (!isPhone(page))
    await expect(link).toHaveAttribute("aria-current", "page");
});
