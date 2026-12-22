import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { ElementHandle, Page, Request, Route } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { accounts, sessions } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { baseURL } from "../support/ports";
import { expect } from "../support/test";
import { makeMember } from "./roster-helpers";
import { click, isPhone, openMenu, shot } from "./shell-helpers";
import { asSystemAdmin, signInMember, test } from "./system-page-helpers";

// The Error check page at /system/error-check: the system admin throws an error
// of each kind on purpose, to see that errors reach PostHog. Nothing reaches
// PostHog from a test, so these prove that each button really throws where it
// says it does, and that nobody else can make HQ throw.
//
// The surface these tests build to:
//
//   /system/error-check, h1 "Error check", with the buttons "Throw in the
//   browser", "Throw in a page", "Throw in a form action", "Throw in a route
//   handler" and "Throw in the background". After every one but the page's, a
//   status line reads: Thrown. Look for "Error check: <kind>" in PostHog.
//   The last three ask the server. While one waits, its button is busy
//   (aria-busy) and all three are disabled. "Thrown." shows only when the error
//   really happened: the action fails on the server, the route answers 500, the
//   background one 202. Any other answer, a lost connection or 15 seconds
//   without an answer shows an alert starting "Couldn't cause the error"
//   instead, and the page raises no uncaught error of its own. A refused form
//   action never says "Thrown." either. With the session ended no cookie is
//   rewritten, so the page stays and shows that alert. A refusal that does
//   rewrite the cookies, as for a login without two-step done, renders the page
//   again in its answer, which sends the login back to sign in.
//   Without JavaScript a line starting "These buttons need JavaScript." shows.
//   /system/error-check/page throws while rendering, after checking access, and
//   shows an error flash with a link "Back to Error check".
//   POST /api/error-check { kind: "route" } throws (500); { kind: "background" }
//   starts a rejected promise nobody awaits (202); another kind is 400. Anyone
//   but the system admin with two-step sign-in done gets 404.

const PATH = "/system/error-check";
const API = "/api/error-check";
const BUTTONS = [
  "Throw in the browser",
  "Throw in a page",
  "Throw in a form action",
  "Throw in a route handler",
  "Throw in the background",
] as const;
type Button = (typeof BUTTONS)[number];

const button = (page: Page, name: Button) =>
  page.getByRole("button", { name, exact: true });

const thrown = (page: Page, kind: string) =>
  expect(page.getByRole("status").filter({ hasText: "Thrown." })).toContainText(
    new RegExp(`Thrown\\. Look for ["“]Error check: ${kind}["”] in PostHog\\.`),
  );

/** Signs in as the system admin and opens the Error check page. */
async function onErrorCheck(page: Page, body: () => Promise<void>) {
  await asSystemAdmin(page, async () => {
    await page.goto(PATH);
    await expect(
      page.getByRole("heading", { level: 1, name: "Error check" }),
    ).toBeVisible();
    await body();
  });
}

const actionPost = (request: Request) =>
  request.method() === "POST" &&
  new URL(request.url()).pathname === PATH &&
  Boolean(request.headers()["next-action"]);

/** Clicks a button and returns the status of the POST /api/error-check it made. */
async function throwByRoute(page: Page, name: Button, kind: string) {
  const answered = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === API,
  );
  await click(button(page, name));
  const response = await answered;
  expect(response.request().postDataJSON()).toEqual({ kind });
  return response.status();
}

const post = (page: Page, kind: string) =>
  page.request.post(API, {
    data: { kind },
    headers: { origin: baseURL },
    maxRedirects: 0,
  });

async function setTwoStepDone(done: boolean) {
  await getDb()
    .update(accounts)
    .set({ twoFactorEnabled: done })
    .where(eq(accounts.isSystemAdmin, true));
}

/** Ends every session the system admin has, as the recovery command does. */
async function endSystemAdminSessions() {
  const db = getDb();
  const [login] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.isSystemAdmin, true));
  await db.delete(sessions).where(eq(sessions.userId, login!.id));
}

test.beforeEach(() => {
  // Each test may wait its turn for the one system admin login.
  test.setTimeout(180_000);
});

test("Confirm the system admin opens Error check, with five ways to throw, in the system admin's shell, and no system page links to it", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    for (const name of BUTTONS) await expect(button(page, name)).toBeVisible();
    // The system admin's shell: its menu, or on a phone, where a page below a
    // top-level one has a way back in the menu button's place, that link here
    // and the menu on System below.
    const expectAdminMenu = async () => {
      const menu = await openMenu(page);
      await expect(
        menu.getByRole("link", { name: "Admins", exact: true }),
      ).toBeVisible();
    };
    if (isPhone(page))
      await expect(
        page
          .getByRole("banner")
          .getByRole("link", { name: "System", exact: true }),
      ).toBeVisible();
    else await expectAdminMenu();
    await shot(page, testInfo, "error-check-page");
    for (const path of [
      "/system",
      "/system/admins",
      "/system/settings",
      "/system/help",
    ]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
      await expect(
        page.locator(`a[href^="${PATH}"]`),
        `${path} has no link to Error check`,
      ).toHaveCount(0);
      if (isPhone(page) && path === "/system") await expectAdminMenu();
    }
  });
});

test("Confirm Throw in the browser raises an uncaught error in the browser and says to look for it in PostHog", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    const error = page.waitForEvent("pageerror");
    await click(button(page, "Throw in the browser"));
    expect((await error).message).toBe("Error check: browser");
    await thrown(page, "browser");
    await shot(page, testInfo, "error-check-browser");
  });
});

test("Confirm Throw in a page opens a page that fails while rendering, with an error flash and a link back to Error check", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    await click(button(page, "Throw in a page"));
    await expect(page).toHaveURL(/\/system\/error-check\/page$/);
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    const back = page.getByRole("link", { name: "Back to Error check" });
    await expect(back).toBeVisible();
    await shot(page, testInfo, "error-check-page-error");
    await click(back);
    await expect(page).toHaveURL(/\/system\/error-check$/);
    await expect(button(page, "Throw in a page")).toBeVisible();
  });
});

test("Confirm Throw in a form action makes the server action fail and says to look for it in PostHog", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    const answered = page.waitForResponse((r) => actionPost(r.request()));
    await click(button(page, "Throw in a form action"));
    expect((await answered).status()).toBe(500);
    await thrown(page, "form action");
    await shot(page, testInfo, "error-check-form-action");
  });
});

test("Confirm Throw in a route handler makes the route handler fail and says to look for it in PostHog", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    expect(await throwByRoute(page, "Throw in a route handler", "route")).toBe(
      500,
    );
    await thrown(page, "route handler");
    await shot(page, testInfo, "error-check-route-handler");
  });
});

test("Confirm Throw in the background is accepted, says to look for it in PostHog, and the server keeps answering", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    expect(
      await throwByRoute(page, "Throw in the background", "background"),
    ).toBe(202);
    await thrown(page, "background failure");
    await shot(page, testInfo, "error-check-background");
    // The rejection nobody awaits didn't stop the server.
    expect((await post(page, "background")).status()).toBe(202);
    await page.reload();
    await expect(button(page, "Throw in the background")).toBeVisible();
  });
});

test("Confirm the error check route answers 400 to a kind it doesn't know and 405 to GET", async ({
  page,
}) => {
  await onErrorCheck(page, async () => {
    expect((await post(page, "nonsense")).status()).toBe(400);
    expect((await page.request.get(API)).status()).toBe(405);
  });
});

test("Confirm pressing all five buttons adds nothing to the audit log", async ({
  page,
}) => {
  // Only the system admin's and the developer's entries: other tests add
  // members' and HQ's own at the same time, while nothing else acts as the
  // system admin during this test's turn with that login.
  const entries = async () =>
    (
      await getDb().$client.query(
        "select count(*)::int as n from audit_log where actor_kind is null or actor_kind in ('system-admin', 'developer')",
      )
    ).rows[0].n as number;

  await onErrorCheck(page, async () => {
    const before = await entries();

    const error = page.waitForEvent("pageerror");
    await click(button(page, "Throw in the browser"));
    await error;
    await thrown(page, "browser");

    const answered = page.waitForResponse((r) => actionPost(r.request()));
    await click(button(page, "Throw in a form action"));
    await answered;
    await thrown(page, "form action");

    await throwByRoute(page, "Throw in a route handler", "route");
    await thrown(page, "route handler");
    await throwByRoute(page, "Throw in the background", "background");
    await thrown(page, "background failure");

    await click(button(page, "Throw in a page"));
    await expect(
      page.getByRole("link", { name: "Back to Error check" }),
    ).toBeVisible();

    expect(await entries()).toBe(before);
  });
});

/** The pages and every kind of request to the route, all refused. */
async function expectRefused(page: Page, who: string, signedOut = false) {
  for (const path of [PATH, `${PATH}/page`]) {
    const res = await page.request.get(path, { maxRedirects: 0 });
    if (signedOut) {
      expect(res.status(), `${who} ${path}`).toBe(307);
      expect(res.headers().location, `${who} ${path}`).toContain(
        "/system/sign-in",
      );
    } else {
      expect(res.status(), `${who} ${path}`).toBe(404);
    }
    expect(await res.text(), `${who} ${path}`).not.toContain("Throw in");
  }
  for (const kind of ["route", "background", "nonsense"]) {
    expect((await post(page, kind)).status(), `${who} POST ${kind}`).toBe(404);
  }
}

test("Confirm signed out, members, admins with either system grant and a system admin without two-step done are refused the Error check pages and route", async ({
  page,
}) => {
  await asSystemAdmin(page, async () => {
    // The same requests do work for the system admin, so a refusal below is
    // about who is asking.
    expect((await page.request.get(PATH)).status()).toBe(200);
    expect((await post(page, "nonsense")).status()).toBe(400);

    await setTwoStepDone(false);
    try {
      for (const kind of ["route", "background", "nonsense"])
        expect(
          (await post(page, kind)).status(),
          `system admin in setup, POST ${kind}`,
        ).toBe(404);
      for (const path of [PATH, `${PATH}/page`]) {
        await page.goto(path);
        await expect(
          page.getByRole("button", { name: /^Throw in/ }),
        ).toHaveCount(0);
        await expect(
          page.getByRole("link", { name: "Back to Error check" }),
        ).toHaveCount(0);
      }
    } finally {
      await setTwoStepDone(true);
    }
  });

  const context = page.context();
  await context.clearCookies();
  await expectRefused(page, "signed out", true);

  await signInMember(context, {});
  await expectRefused(page, "a member");

  await context.clearCookies();
  await signInMember(context, { admin: true, grant: true });
  await expectRefused(page, "an admin who sees the System page");

  await context.clearCookies();
  const switcher = await signInMember(context, { admin: true });
  await getDb().$client.query(
    "insert into system_grants (member_id, permission) values ($1, 'change-feature-switches')",
    [switcher.id],
  );
  await expectRefused(page, "an admin who changes feature switches");
});

test("Confirm the form action refuses a replay of the system admin's request by anyone else", async ({
  page,
  browser,
}) => {
  const member = await makeMember({
    lastName: `ErrorCheck${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  await onErrorCheck(page, async () => {
    const sent = page.waitForRequest(actionPost);
    await click(button(page, "Throw in a form action"));
    const request = await sent;
    await thrown(page, "form action");

    const data = request.postDataBuffer() ?? undefined;
    // Everything the browser sent but its cookies, which each sender adds.
    const headers = Object.fromEntries(
      Object.entries(await request.allHeaders()).filter(
        ([name]) =>
          !name.startsWith(":") &&
          !["cookie", "content-length", "host"].includes(name),
      ),
    );
    const replay = async (from: Page, path = PATH) =>
      (
        await from.request.post(path, { headers, data, maxRedirects: 0 })
      ).status();

    // The replay is faithful: for the system admin it throws again.
    expect(await replay(page)).toBe(500);

    // Signed out, and a system admin still in setup, get past the proxy, so
    // only the action's own check stands in their way.
    const signedOut = await browser.newContext({ baseURL });
    const asMember = await browser.newContext({ baseURL });
    try {
      expect(
        await replay(await signedOut.newPage()),
        "signed out",
      ).toBeLessThan(500);

      await signIn(asMember, member.email);
      const memberPage = await asMember.newPage();
      for (const path of [PATH, "/"])
        expect(
          await replay(memberPage, path),
          `a member, to ${path}`,
        ).toBeLessThan(500);

      await setTwoStepDone(false);
      try {
        expect(await replay(page), "system admin in setup").toBeLessThan(500);
      } finally {
        await setTwoStepDone(true);
      }
    } finally {
      await signedOut.close();
      await asMember.close();
    }
  });
});

/** The buttons whose error happens on the server. */
const SERVER_BUTTONS = [
  {
    name: "Throw in a form action",
    kind: "form action",
    path: PATH,
    // Answers that aren't the error this button asks for.
    wrong: [404],
  },
  {
    name: "Throw in a route handler",
    kind: "route handler",
    path: API,
    wrong: [404, 200],
  },
  {
    name: "Throw in the background",
    kind: "background failure",
    path: API,
    wrong: [404, 200],
  },
] as const;

/** Answers the button's POSTs in the browser's place. */
const onPost = (page: Page, path: string, answer: (route: Route) => unknown) =>
  page.route(`**${path}`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await answer(route);
  });

/** Keeps the button's POSTs waiting; `first` is the first one sent. */
async function hold(page: Page, path: string) {
  const sent: Route[] = [];
  let arrived: (route: Route) => void;
  const first = new Promise<Route>((resolve) => (arrived = resolve));
  await onPost(page, path, (route) => {
    sent.push(route);
    arrived(route);
  });
  return { first, sent };
}

// Found while nothing is running, and kept, since a busy button may be worded
// differently.
const serverButtons = (page: Page) =>
  Promise.all(
    SERVER_BUTTONS.map(
      async ({ name }) => (await button(page, name).elementHandle())!,
    ),
  );

const states = (handles: ElementHandle[]) =>
  Promise.all(
    handles.map(async (handle) => ({
      busy: (await handle.getAttribute("aria-busy")) === "true",
      disabled: await handle.isDisabled(),
    })),
  );

/** The pressed button is busy, and none of the three can be pressed. */
const expectWaiting = (handles: ElementHandle[], pressed: string) =>
  expect
    .poll(() => states(handles))
    .toEqual(
      SERVER_BUTTONS.map(({ name }) => ({
        busy: name === pressed,
        disabled: true,
      })),
    );

const expectIdle = (handles: ElementHandle[]) =>
  expect
    .poll(() => states(handles))
    .toEqual(SERVER_BUTTONS.map(() => ({ busy: false, disabled: false })));

const failure = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("alert")
    .filter({ hasText: /^Couldn['’]t cause the error/ });

const thrownStatus = (page: Page) =>
  page.getByRole("status").filter({ hasText: "Thrown." });

/** The page says it couldn't, claims nothing, and can be tried again. */
async function expectCouldNot(
  page: Page,
  handles: ElementHandle[],
  what: string,
) {
  await expect(failure(page), what).toBeVisible();
  await expect(thrownStatus(page), what).toHaveCount(0);
  await expectIdle(handles);
}

/** The errors nothing on the page caught, from here on. */
function uncaught(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

for (const { name, kind, path, wrong } of SERVER_BUTTONS) {
  test(`Confirm ${name} is busy, with all three server buttons disabled, until the answer comes`, async ({
    page,
  }, testInfo) => {
    await onErrorCheck(page, async () => {
      const errors = uncaught(page);
      const handles = await serverButtons(page);
      await expectIdle(handles);
      const held = await hold(page, path);

      await click(button(page, name));
      const request = await held.first;
      await expectWaiting(handles, name);
      await expect(thrownStatus(page)).toHaveCount(0);
      await shot(page, testInfo, `error-check-waiting-${kind}`);
      expect(held.sent).toHaveLength(1);

      await request.continue();
      await thrown(page, kind);
      await expectIdle(handles);
      await expect(failure(page)).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  });

  test(`Confirm ${name} says it couldn't cause the error, and not Thrown, on another answer, a lost connection or 15 seconds of silence`, async ({
    page,
  }, testInfo) => {
    // Lets the test move the page's time on instead of waiting it out.
    await page.clock.install();
    await onErrorCheck(page, async () => {
      const errors = uncaught(page);
      const faults: [string, (route: Route) => unknown][] = [
        ...wrong.map((status): [string, (route: Route) => unknown] => [
          `answered ${status}`,
          (route) =>
            route.fulfill({
              status,
              contentType: "text/plain",
              body: "Not what was asked for",
            }),
        ]),
        ["connection lost", (route) => route.abort("connectionfailed")],
      ];
      for (const [what, answer] of faults) {
        await page.goto(PATH);
        const handles = await serverButtons(page);
        await onPost(page, path, answer);
        await click(button(page, name));
        await expectCouldNot(page, handles, what);
        await page.unroute(`**${path}`);
      }
      await shot(page, testInfo, `error-check-failed-${kind}`);

      await page.goto(PATH);
      const handles = await serverButtons(page);
      const held = await hold(page, path);
      await click(button(page, name));
      await held.first;
      await page.clock.fastForward(10_000);
      await expectWaiting(handles, name);
      await expect(failure(page)).toHaveCount(0);
      await page.clock.fastForward(6_000);
      await expectCouldNot(page, handles, "no answer in 15 seconds");
      expect(errors).toEqual([]);
      await page.unroute(`**${path}`);
    });
  });
}

test("Confirm a form action the server refuses sends the login back to sign in, and never says Thrown, the earlier one gone too", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    const errors = uncaught(page);
    await click(button(page, "Throw in a form action"));
    await thrown(page, "form action");
    await expect(button(page, "Throw in a form action")).toBeEnabled();

    // Notes any status saying Thrown that appears from here on, however
    // briefly, since the page is about to be left.
    const said: string[] = [];
    await page.exposeFunction("noteThrown", (text: string) => said.push(text));
    await page.evaluate(() => {
      const { noteThrown } = window as unknown as {
        noteThrown: (text: string) => void;
      };
      new MutationObserver((changes) => {
        for (const node of changes.flatMap((c) => [...c.addedNodes]))
          if (node.textContent?.includes("Thrown."))
            noteThrown(node.textContent);
      }).observe(document.body, { childList: true, subtree: true });
    });

    // The page is still open, but the system admin is now back in setup, so
    // the action does nothing.
    await setTwoStepDone(false);
    try {
      const answered = page.waitForResponse((r) => actionPost(r.request()));
      await click(button(page, "Throw in a form action"));
      expect((await answered).status()).toBeLessThan(500);
      await expect(page).toHaveURL(/\/system\/sign-in(\?|$)/);
      await expect(
        page.getByRole("heading", { name: /^Sign in to / }),
      ).toBeVisible();
      await expect(thrownStatus(page)).toHaveCount(0);
      await shot(page, testInfo, "error-check-refused");
      expect(said).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await setTwoStepDone(true);
    }
  });
});

test("Confirm a form action pressed after the session ended says it couldn't cause the error, on the same page, and takes the earlier Thrown away", async ({
  page,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    const errors = uncaught(page);
    const handles = await serverButtons(page);
    await click(button(page, "Throw in a form action"));
    await thrown(page, "form action");
    await expectIdle(handles);

    // The page is still open and the browser still sends its cookie, but the
    // session behind it is gone.
    await endSystemAdminSessions();
    const sent = page.waitForResponse((r) => actionPost(r.request()));
    await click(button(page, "Throw in a form action"));
    const answered = await sent;
    expect((await answered.request().allHeaders()).cookie).toContain(
      "session_token",
    );
    expect(answered.status()).toBeLessThan(500);

    await expectCouldNot(page, handles, "session ended");
    await expect(page).toHaveURL(/\/system\/error-check$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await shot(page, testInfo, "error-check-session-ended");
    expect(errors).toEqual([]);
  });
});

test("Confirm Error check says its buttons need JavaScript when it is off", async ({
  page,
  browser,
}, testInfo) => {
  await onErrorCheck(page, async () => {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
    });
    try {
      await context.addCookies(await page.context().cookies());
      const plain = await context.newPage();
      await plain.goto(PATH);
      await expect(
        plain.getByText(/^These buttons need JavaScript\./),
      ).toBeVisible();
      await shot(plain, testInfo, "error-check-no-javascript");
    } finally {
      await context.close();
    }
  });
});
