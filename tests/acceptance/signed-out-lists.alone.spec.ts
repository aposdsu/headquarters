import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { expect, test } from "../support/test";
import { makeAccountType } from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { asksBeforeLeaving } from "./sign-out-helpers";
import {
  ENDED_ON_SERVER,
  makeMember,
  saveRefusedThenSignIn,
  startSession,
  tag,
  useOwnClientAddress,
} from "./signed-out-helpers";

// The graduation order as the member left it when their session ended. The
// chapter has one order, so this runs one at a time after the other specs and
// puts back what it found.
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

/** Saves an order as the seeded system admin, without going through a screen. */
async function setOrder(order: Order) {
  const { setGraduationOrder } = await load("server/actions/graduation.ts");
  const { rows } = await getDb().$client.query(
    "select id from members where email = $1",
    [SEEDED.admin],
  );
  // The servers get every switch on from their own environment; this call
  // runs in the test's process.
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    const result = await setGraduationOrder(
      getDb(),
      { memberId: String(rows[0]!.id) },
      order,
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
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
