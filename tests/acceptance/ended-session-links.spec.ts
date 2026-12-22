import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import {
  eventSignUps,
  grants,
  members,
  rolePermissions,
  roles,
  sessions,
} from "../../server/db/schema.ts";
import { sessionCookies } from "../support/auth";
import { expect, test } from "../support/test";
import {
  acceptInvitation,
  invitePerson,
  test as onboardingTest,
} from "./onboarding-helpers";
import { makeAudienceEvent } from "./events-helpers";
import { THIS_TERM } from "./roster-helpers";
import {
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import { signInHeading } from "./sign-out-helpers";
import { asSystemAdmin } from "./system-page-helpers";

// A session ended on the server while the browser still holds its cookie:
// following a link must open sign-in, not a page with nothing on it. The app
// shell stays mounted as links are followed, so no test here reloads the page
// between the session ending and sign-in showing.
//
// Each test makes its own member, so parallel tests share nothing.
needsDatabase();

const PASSWORD = "a-long-made-up-password-for-tests";

// Sign-in attempts are limited per client address, so each test has its own.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
});

/** A member who signs in with PASSWORD, with these permissions this term. */
async function makeMember(...permissions: string[]) {
  const db = getDb();
  const t = randomUUID().slice(0, 8);
  const email = `ended-${t}@example.test`;
  const { id: accountId } = await createAccount(db, {
    email,
    password: PASSWORD,
    name: `Pat ${t}`,
  });
  const [member] = await db
    .insert(members)
    .values({ firstName: "Pat", lastName: t, email, accountId })
    .returning({ id: members.id });
  if (permissions.length) {
    const [role] = await db
      .insert(roles)
      .values({ name: `Ended session ${t}` })
      .returning({ id: roles.id });
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role!.id, permission })),
      );
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: THIS_TERM, memberId: member!.id });
  }
  return { email, accountId, id: member!.id };
}

type Member = Awaited<ReturnType<typeof makeMember>>;

/** Signs in without the form. The 5-minute cached session cookie is left out. */
async function startSession(context: BrowserContext, member: Member) {
  const cookies = await sessionCookies(getDb(), member.email);
  await context.addCookies(cookies.filter((c) => !/session_data/.test(c.name)));
}

/** Ends the session on the server. The browser keeps its session cookie. */
async function endSession(context: BrowserContext, member: Member) {
  await getDb().delete(sessions).where(eq(sessions.userId, member.accountId));
  // The cached copy would otherwise answer for 5 more minutes.
  await context.clearCookies({ name: /session_data/ });
  expect(
    (await context.cookies()).some((c) => /session_token/.test(c.name)),
    "the browser still holds the session cookie",
  ).toBe(true);
}

const main = (page: Page) => page.getByRole("main");

/** Something each page only draws for a signed-in member, so not its title. */
const CONTENT = {
  "/": (page: Page) => main(page).getByText("Fall 2026", { exact: true }),
  "/events": (page: Page) => page.getByRole("region", { name: "Calendar" }),
  "/members": (page: Page) => page.getByPlaceholder("Search members"),
  "/groups": (page: Page) => control(main(page), "New group"),
  "/tasks/new": (page: Page) => page.getByLabel("Title"),
} satisfies Record<string, (page: Page) => Locator>;
type Path = keyof typeof CONTENT;

const shown = (target: Locator) => target.filter({ visible: true }).first();

const expectContent = (page: Page, path: Path) =>
  expect(shown(CONTENT[path](page)), `${path}'s content`).toBeVisible();

/** A link in the menu: the drawer on a phone, the sidebar on a desktop. */
async function menuLink(page: Page, name: string) {
  const menu = isPhone(page)
    ? await openMenu(page)
    : page.getByRole("navigation", { name: "Menu" });
  return menu.getByRole("link", { name, exact: true });
}

const follow = async (page: Page, name: string) =>
  click(await menuLink(page, name));

/** Counts the requests to the route that clears an ended session's cookie. */
function countSessionEnded(page: Page) {
  const seen = { count: 0 };
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/session-ended") seen.count++;
  });
  return seen;
}

async function expectSignIn(page: Page) {
  await expect(signInHeading(page)).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
}

/**
 * Sign-in is showing and it settled there: a handful of requests at most, not
 * a loop, and none while signing in. Signing in then lands on the page the
 * link was opening, with its content and no internal query.
 */
async function signInAndLand(
  page: Page,
  ended: { count: number },
  member: Member,
  path: Path,
) {
  await expectSignIn(page);
  const address = new URL(page.url());
  expect(address.searchParams.get("next") ?? "/").not.toContain("_rsc");
  const redirects = ended.count;
  expect(redirects, "requests to /session-ended").toBeGreaterThan(0);
  expect(redirects, "requests to /session-ended").toBeLessThanOrEqual(5);

  await signInTo(page, member, path);
  expect(ended.count, "nothing sends a signed-in member away").toBe(redirects);
}

/** Signs in on the sign-in screen and lands on `path`, with its content. */
async function signInTo(page: Page, member: Member, path: Path) {
  await page.getByLabel("Email").fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));

  await expect(page).toHaveURL((url) => url.pathname === path);
  await expectContent(page, path);
  expect(page.url()).not.toContain("_rsc");
}

for (const { from, to, name } of [
  { from: "/events", to: "/", name: "Home" },
  { from: "/", to: "/events", name: "Events" },
] as const) {
  test(`Confirm following ${name} after the session ended opens sign-in, and signing in lands on it`, async ({
    context,
    page,
  }, testInfo) => {
    const member = await makeMember();
    const ended = countSessionEnded(page);
    await startSession(context, member);
    await page.goto(from);
    await expectContent(page, from);
    await endSession(context, member);

    await follow(page, name);
    await expectSignIn(page);
    await shot(page, testInfo, "sign-in-after-link");
    await signInAndLand(page, ended, member, to);
  });
}

// Pages that otherwise say not found or no permission to someone with no member.
// Each is behind a feature switch too.
for (const { name, to } of [
  { name: "Members", to: "/members" },
  { name: "Groups and positions", to: "/groups" },
] as const) {
  test(`Confirm following ${name} after the session ended opens sign-in, not a page saying it can't be seen`, async ({
    context,
    page,
  }) => {
    const member = await makeMember("manage-groups-and-positions");
    const ended = countSessionEnded(page);
    await startSession(context, member);
    await page.goto("/");
    await expectContent(page, "/");
    await endSession(context, member);

    await follow(page, name);
    await signInAndLand(page, ended, member, to);
  });
}

test("Confirm following New task after the session ended opens sign-in, not a page saying it can't be seen", async ({
  context,
  page,
}) => {
  const member = await makeMember("create-tasks");
  const ended = countSessionEnded(page);
  await startSession(context, member);
  await page.goto("/requirements");
  const newTask = shown(control(main(page), "New task"));
  await expect(newTask).toBeVisible();
  await endSession(context, member);

  await click(newTask);
  await signInAndLand(page, ended, member, "/tasks/new");
});

/** Resolves once Next has fetched the page ahead of its link being followed. */
const prefetchOf = (page: Page, path: string) =>
  page.waitForResponse((response) => {
    const headers = response.request().headers();
    return (
      new URL(response.url()).pathname === path &&
      Boolean(
        headers["next-router-prefetch"] ??
        headers["next-router-segment-prefetch"],
      )
    );
  });

for (const { name, to } of [
  { name: "Events", to: "/events" },
  { name: "Members", to: "/members" },
] as const) {
  test(`Confirm following ${name} opens sign-in when the link was fetched ahead before the session ended`, async ({
    context,
    page,
  }) => {
    const member = await makeMember();
    const ended = countSessionEnded(page);
    await startSession(context, member);
    const prefetched = prefetchOf(page, to);
    await page.goto("/");
    await expectContent(page, "/");
    // Next fetches a link ahead once it's in view or under the pointer.
    const link = await menuLink(page, name);
    await link.hover();
    await (await prefetched).finished();
    await endSession(context, member);

    await click(link);
    await signInAndLand(page, ended, member, to);
  });
}

test("Confirm pressing Back after the session ended, and after sign-in opens, never leaves an empty page or a loop", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember();
  const ended = countSessionEnded(page);
  await startSession(context, member);
  await page.goto("/");
  await expectContent(page, "/");
  await follow(page, "Events");
  await expectContent(page, "/events");
  await endSession(context, member);

  // Sign-in, or a page with something on it: a title alone is neither.
  const notEmpty = () =>
    expect(
      shown(
        signInHeading(page).or(CONTENT["/"](page)).or(CONTENT["/events"](page)),
      ),
    ).toBeVisible();

  await page.goBack();
  await notEmpty();
  // Back may open sign-in itself; otherwise the next link does.
  if (!(await signInHeading(page).isVisible())) await follow(page, "Events");
  await expectSignIn(page);
  const redirects = ended.count;

  await page.goBack();
  await notEmpty();
  await shot(page, testInfo, "back-from-sign-in");
  await page.goForward();
  await notEmpty();
  expect(ended.count, "requests to /session-ended").toBeLessThanOrEqual(
    redirects + 2,
  );
  expect(ended.count, "requests to /session-ended").toBeLessThanOrEqual(5);
});

test("Confirm a member whose session is fine is never sent to sign-in by following links", async ({
  context,
  page,
}) => {
  const member = await makeMember("manage-groups-and-positions");
  const ended = countSessionEnded(page);
  await startSession(context, member);
  await page.goto("/");
  await expectContent(page, "/");
  for (const [name, path] of [
    ["Events", "/events"],
    ["Home", "/"],
    ["Members", "/members"],
    ["Home", "/"],
    ["Groups and positions", "/groups"],
  ] as const) {
    // So each page is checked against the database, not the cached cookie.
    await context.clearCookies({ name: /session_data/ });
    await follow(page, name);
    await expect(page).toHaveURL((url) => url.pathname === path);
    await expectContent(page, path);
    await expect(signInHeading(page)).toHaveCount(0);
  }
  expect(ended.count, "requests to /session-ended").toBe(0);
});

// /calendar is in the app shell but not in the menu; it forwards to Events.
for (const { when, cookieKept } of [
  { when: "after the session ended", cookieKept: true },
  { when: "with no session cookie", cookieKept: false },
]) {
  test(`Confirm opening /calendar ${when} shows sign-in, and signing in lands on Events`, async ({
    context,
    page,
  }) => {
    const member = await makeMember();
    if (cookieKept) {
      await startSession(context, member);
      await endSession(context, member);
    }

    await page.goto("/calendar");
    await expectSignIn(page);
    await signInTo(page, member, "/events");
  });
}

// ---- an event's calendar file -------------------------------------------------
//
// "Apple, Outlook or another app" in Add to calendar saves the event as a file.
// Someone who isn't signed in gets sign-in instead, in the same tab, and never a
// file: the sign-in page saved as one would be no use to them.

const APPLE = "Apple, Outlook or another app";

/** An event the member is signed up for, so its page offers Add to calendar. */
async function signedUpEvent(member: Member) {
  const title = `Calendar file ${randomUUID().slice(0, 8)}`;
  const id = await makeAudienceEvent({ title });
  await getDb()
    .insert(eventSignUps)
    .values({ eventId: id, memberId: member.id });
  return { id, title };
}

/** The names of the files the browser starts saving from here on. */
function recordDownloads(page: Page) {
  const saved: string[] = [];
  page.on("download", (download) => saved.push(download.suggestedFilename()));
  return saved;
}

/** Sign-in is showing, and signing in opens the event's page, not the file's address. */
async function signInToEvent(
  page: Page,
  member: Member,
  event: { id: string; title: string },
) {
  await expectSignIn(page);
  expect(new URL(page.url()).searchParams.get("next")).toBe(
    `/events/${event.id}`,
  );
  await page.getByLabel("Email").fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));

  await expect(page).toHaveURL((url) => url.pathname === `/events/${event.id}`);
  await expect(
    page.getByRole("heading", { name: event.title, level: 1 }),
  ).toBeVisible();
  await expect(shown(page.getByText("You're signed up"))).toBeVisible();
}

const SIGNED_OUT = [
  { when: "after the session ended", end: endSession },
  {
    when: "with no session cookie",
    end: async (context: BrowserContext) => context.clearCookies(),
  },
];

for (const { when, end } of SIGNED_OUT) {
  test(`Confirm choosing ${APPLE} ${when} opens sign-in, saves no file, and signing in opens the event`, async ({
    context,
    page,
  }, testInfo) => {
    const member = await makeMember();
    const event = await signedUpEvent(member);
    const saved = recordDownloads(page);
    await startSession(context, member);
    await page.goto(`/events/${event.id}`);
    await click(shown(control(page, "Add to calendar")));
    const item = shown(
      page.getByRole("menuitem", { name: APPLE }).or(control(page, APPLE)),
    );
    await expect(item).toBeVisible();
    await end(context, member);

    await click(item);
    await expectSignIn(page);
    await shot(page, testInfo, "sign-in-instead-of-calendar-file");
    await signInToEvent(page, member, event);
    expect(saved, "files saved").toEqual([]);
  });

  test(`Confirm opening a calendar file's address ${when} opens sign-in, saves no file, and signing in opens the event`, async ({
    context,
    page,
  }) => {
    const member = await makeMember();
    const event = await signedUpEvent(member);
    const saved = recordDownloads(page);
    await startSession(context, member);
    await end(context, member);

    await page.goto(`/events/${event.id}/calendar.ics`);
    await signInToEvent(page, member, event);
    expect(saved, "files saved").toEqual([]);
  });
}

test("Confirm a signed-in member opening the calendar file of an event that doesn't exist sees that it's no longer available, and no file is saved", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  const saved = recordDownloads(page);
  await startSession(context, member);
  const id = randomUUID();
  await page.goto(`/events/${id}/calendar.ics`);
  await expect(
    page.getByRole("heading", { name: "This is no longer available" }),
  ).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === `/events/${id}`);
  await expect(signInHeading(page)).toHaveCount(0);
  expect(saved, "files saved").toEqual([]);
});

test("Confirm the system admin who opens a chapter page's address goes to the system pages and stays signed in", async ({
  page,
}) => {
  const ended = countSessionEnded(page);
  await asSystemAdmin(page, async () => {
    for (const path of ["/events", "/members", "/tasks/new", "/calendar"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/system$/);
      await expect(signInHeading(page)).toHaveCount(0);
    }
    await page.goto("/system");
    await expect(page).toHaveURL(/\/system$/);
    expect(ended.count, "requests to /session-ended").toBe(0);
  });
});

onboardingTest(
  "Confirm a member still onboarding who opens a chapter page's address goes to onboarding and stays signed in",
  async ({ page }) => {
    const ended = countSessionEnded(page);
    const invited = await invitePerson();
    await acceptInvitation(page, invited.link);
    for (const path of ["/events", "/members", "/tasks/new"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/welcome\/about$/);
    }
    expect(ended.count, "requests to /session-ended").toBe(0);
  },
);
