import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { expect, test } from "../support/test";
import { keepRows } from "./chapter-settings-helpers";
import { expectHydrated } from "./people-import-helpers";
import { makeAccountType } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { asksBeforeLeaving } from "./sign-out-helpers";
import {
  ENDED_ON_SERVER,
  makeMember,
  saveRefusedThenSignIn,
  startSession,
  tag,
  useOwnClientAddress,
} from "./signed-out-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// The graduation order and the Venmo account as the member left them when their
// session ended. The chapter has one of each, so these run one at a time after
// the other specs and put back what they found.
needsDatabase();

// By a built path, so type checking the app's build doesn't depend on the
// module a test reaches for.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (specifier: string): Promise<any> => import("../../" + specifier);

type Order = { accountTypeIds: string[] };

async function savedOrder(): Promise<Order> {
  const { getGraduationOrder } = await load("server/graduation.ts");
  return getGraduationOrder(getDb());
}

/** Runs an action as the seeded system admin, without going through a screen. */
async function asAdmin(path: string, name: string, input: unknown) {
  const action = (await load(path))[name];
  const { rows } = await getDb().$client.query(
    "select id from members where email = $1",
    [SEEDED.admin],
  );
  // The servers get every switch on from their own environment; this call
  // runs in the test's process.
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    const result = await action(
      getDb(),
      { memberId: String(rows[0]!.id) },
      input,
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}

const setOrder = (order: Order) =>
  asAdmin("server/actions/graduation.ts", "setGraduationOrder", order);

const setVenmo = (venmoAccount: string) =>
  asAdmin("server/actions/store.ts", "setVenmoAccount", { venmoAccount });

async function savedVenmo(): Promise<string | null> {
  const { getVenmoAccount } = await load("server/store.ts");
  return getVenmoAccount(getDb());
}

let found: Order | undefined;
test.beforeEach(async ({ context }) => {
  await useOwnClientAddress(context);
  found = await savedOrder();
});
test.afterEach(async () => {
  if (found) await setOrder(found);
});

/** The order as the Graduation order box lists it. */
const listed = async (page: Page) =>
  (
    await page
      .getByRole("main")
      .getByRole("button", { name: /from the graduation order$/ })
      .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? ""))
  ).map((label) =>
    label.replace(/^Remove (.*) from the graduation order$/, "$1"),
  );

test("Confirm a graduation order with a type moved down, one removed and one added is still so after signing in, and Save changes stores it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const pledge = await makeAccountType(`Pledge${t}`);
  const brother = await makeAccountType(`Brother${t}`);
  const senior = await makeAccountType(`Senior${t}`);
  const grad = await makeAccountType(`Grad${t}`);
  const start = {
    accountTypeIds: [pledge.id, brother.id, senior.id],
  };
  await setOrder(start);
  const member = await makeMember("change-chapter-settings");
  const left = [brother.name, pledge.name, grad.name];

  await startSession(context, member);
  await page.goto("/settings/chapter/account-types");
  await expect
    .poll(() => listed(page))
    .toEqual([pledge.name, brother.name, senior.name]);
  await click(page.getByRole("button", { name: `Move ${pledge.name} down` }));
  await click(
    page.getByRole("button", {
      name: `Remove ${senior.name} from the graduation order`,
    }),
  );
  await click(page.getByRole("button", { name: "Add an account type" }));
  await click(page.getByRole("menuitem", { name: grad.name }));
  await expect.poll(() => listed(page)).toEqual(left);
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(
    page,
    member,
    page.getByRole("button", { name: "Save changes" }),
  );
  await expect.poll(() => listed(page)).toEqual(left);
  await shot(page, testInfo, "graduation-order-back");
  expect(await savedOrder()).toEqual(start);

  await click(page.getByRole("button", { name: "Save changes" }));
  await expect.poll(savedOrder).toEqual({
    accountTypeIds: [brother.id, pledge.id, grad.id],
  });
});

test("Confirm a type added to the graduation order, saved, then removed is still removed after signing in, and Save changes stores the order without it", async ({
  context,
  page,
}) => {
  const t = tag();
  const pledge = await makeAccountType(`Pledge${t}`);
  const brother = await makeAccountType(`Brother${t}`);
  const grad = await makeAccountType(`Grad${t}`);
  const start = {
    accountTypeIds: [pledge.id, brother.id],
  };
  await setOrder(start);
  const member = await makeMember("change-chapter-settings");
  const without = [pledge.name, brother.name];
  const save = page.getByRole("button", { name: "Save changes" });

  await startSession(context, member);
  await page.goto("/settings/chapter/account-types");
  await expect.poll(() => listed(page)).toEqual(without);
  await click(page.getByRole("button", { name: "Add an account type" }));
  await click(page.getByRole("menuitem", { name: grad.name }));
  // The save is held on its way, so the type is surely taken off before the
  // saved order comes back to the page.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.headers()["next-action"])
      await held;
    await route.fallback();
  });
  await click(save);
  await expect(page.getByRole("button", { name: /Saving/ })).toBeVisible();
  await click(
    page.getByRole("button", {
      name: `Remove ${grad.name} from the graduation order`,
    }),
  );
  await expect.poll(() => listed(page)).toEqual(without);
  release();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  // Leaving asks once the saved order is here, with the type in it: taking it
  // off is what isn't saved.
  await expect.poll(() => asksBeforeLeaving(page)).toBe(true);
  expect(await listed(page)).toEqual(without);
  await expect(
    page.getByText(/This has changed since you opened it/),
  ).toHaveCount(0);
  expect(await savedOrder()).toEqual({
    accountTypeIds: [pledge.id, brother.id, grad.id],
  });
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, save);
  await expect.poll(() => listed(page)).toEqual(without);

  await click(save);
  await expect.poll(savedOrder).toEqual(start);
});

/** Money settings with the account saved as `first`, then as `second` from the form. */
async function savedTwice(page: Page, first: string, second: string) {
  const field = page.getByLabel("Venmo account", { exact: true });
  const save = page.getByRole("button", { name: "Save changes" });
  await page.goto("/settings/chapter/money");
  await expect(field).toHaveValue(first);
  await expectHydrated(save);
  await field.fill(second);
  await click(save);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect.poll(savedVenmo).toBe(second);
  return { field, save };
}

test.describe("The Venmo account after a save", () => {
  let restore: (() => Promise<void>) | undefined;
  test.beforeEach(async ({ page }) => {
    test.skip(isPhone(page), "the same at both widths");
    restore = await keepRows(["venmoAccount"]);
  });
  test.afterEach(async () => {
    await restore?.();
    restore = undefined;
  });

  test("Confirm a setting saved and then put back as it was is still put back after signing in, and Save changes stores it", async ({
    context,
    page,
  }) => {
    const t = tag();
    const [first, second] = [`@a-${t}`, `@b-${t}`];
    await setVenmo(first);
    const member = await makeMember("change-chapter-settings");

    await startSession(context, member);
    const { field, save } = await savedTwice(page, first, second);
    await field.fill(first);
    await ENDED_ON_SERVER.end(context, member);

    await saveRefusedThenSignIn(page, member, save);
    await expect(field).toHaveValue(first);
    expect(await savedVenmo()).toBe(second);

    await click(save);
    await expect.poll(savedVenmo).toBe(first);
  });

  test("Confirm a setting saved and left alone shows someone else's newer value after signing in, not the one saved before it", async ({
    context,
    page,
  }) => {
    const t = tag();
    const [first, second, theirs] = [`@a-${t}`, `@b-${t}`, `@c-${t}`];
    await setVenmo(first);
    const member = await makeMember("change-chapter-settings");

    await startSession(context, member);
    const { field, save } = await savedTwice(page, first, second);
    await ENDED_ON_SERVER.end(context, member);

    await saveRefusedThenSignIn(page, member, save, () => setVenmo(theirs));
    // Anything kept is back in the field once the page has taken over, so what
    // saves now is what the member sees.
    await expectHydrated(save);
    await expect(field).toHaveValue(theirs);
    await click(save);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(field).toHaveValue(theirs);
    expect(await savedVenmo()).toBe(theirs);
  });
});
