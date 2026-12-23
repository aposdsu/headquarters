import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { main, makeMember, tag } from "./roster-helpers";
import {
  addNextTermHolder,
  hasRosterPermission,
  makePosition,
  memberName,
  signInAs,
  taskUrl,
} from "./transitions-helpers";

// The hand-over between terms, screens. Each test makes its own position (named
// with a random tag), holders and a role the position gives, and watches that
// role's permission ("Manage the roster", which opens Membership) move. The
// end-to-end server can't pin the clock, so what happens on a term's last day
// when nobody completes it is in transitions.test.ts, with the clock pinned.
// The switched-off server is in transitions.switches-off.spec.ts.
//
// Assumed from the design: this term is Fall 2026 and next term Spring 2027
// (seeded); the hand-over task is at /tasks/{id}; each account step is a
// checkbox named by its title; "Tick off my part" is a button.

needsDatabase();

const STEPS = [
  "Change the backup phone number",
  "Change the backup email",
  "Turn on 2-Step Verification on your phone",
  "Change the password",
];

test("Confirm adding next term's holders from a position's page starts a hand-over that appears on the outgoing and incoming holders' task lists and on the position's page, and a position with nobody added has none", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({ outgoing: [out] });
  const idle = await makePosition({ outgoing: [out] });

  await signIn(context, SEEDED.admin);
  await page.goto(idle.url);
  await expect(page.getByRole("heading", { name: /Hand-over to/ })).toHaveCount(
    0,
  );

  await addNextTermHolder(page, position.url, inc);
  await expect(
    page.getByText(
      `Added ${memberName(inc)}. The hand-over task is on both terms' holders' task lists.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Hand-over to Spring 2027" }),
  ).toBeVisible();
  // The label turns to "Due soon" in the last 7 days of the term, so either holds.
  await expect(
    page.getByText(/^(Not started|Due soon)$/).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Open the hand-over task" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Complete it for them" }),
  ).toBeVisible();
  await shot(page, testInfo, "hand-over-started");

  for (const who of [out, inc]) {
    await signInAs(context, who.email);
    await page.goto("/tasks");
    await expect(
      main(page).getByText(`Hand over ${position.name}`),
    ).toBeVisible();
    await expect(
      main(page).getByRole("checkbox", { name: `Hand over ${position.name}` }),
    ).toHaveCount(0);
    await expect(main(page).getByText(`Hand over ${idle.name}`)).toHaveCount(0);
  }
});

test("Confirm a position with its own account shows the incoming holder the four account steps first, with the tick disabled until they are done, while the outgoing holder sees them read only and can tick at once", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({ outgoing: [out], account: true });
  const plain = await makePosition({ outgoing: [out] });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, inc);
  await addNextTermHolder(page, plain.url, inc);
  const url = await taskUrl(position.id);

  await signInAs(context, inc.email);
  await page.goto(url);
  await expect(
    page.getByRole("heading", { name: `Hand over ${position.name}` }),
  ).toBeVisible();
  await expect(
    page.getByText("First, take over the position account"),
  ).toBeVisible();
  await expect(
    main(page).getByText(position.account!, { exact: true }),
  ).toBeVisible();
  for (const step of STEPS) {
    await expect(page.getByRole("checkbox", { name: step })).toBeVisible();
  }
  await expect(
    page.getByRole("button", { name: "Tick off my part" }),
  ).toBeDisabled();
  await expect(page.getByText("Finish the account steps first.")).toBeVisible();
  await shot(page, testInfo, "hand-over-account-steps");

  await signInAs(context, out.email);
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Tick off my part" }),
  ).toBeEnabled();
  for (const step of STEPS) {
    await expect(page.getByRole("checkbox", { name: step })).toBeDisabled();
  }

  // A position with no account of its own has no account steps.
  await signInAs(context, inc.email);
  await page.goto(await taskUrl(plain.id));
  await expect(
    page.getByRole("heading", { name: `Hand over ${plain.name}` }),
  ).toBeVisible();
  await expect(
    page.getByText("First, take over the position account"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Tick off my part" }),
  ).toBeEnabled();
});

test("Confirm when one outgoing and one incoming holder have both ticked, the incoming holder gets the position's permissions at once, before their term starts, and the outgoing holder loses them", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({ outgoing: [out], account: true });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, inc);
  const url = await taskUrl(position.id);

  await signInAs(context, out.email);
  expect(await hasRosterPermission(page)).toBe(true);
  await signInAs(context, inc.email);
  expect(await hasRosterPermission(page)).toBe(false);

  await signInAs(context, out.email);
  await page.goto(url);
  await click(page.getByRole("button", { name: "Tick off my part" }));
  await expect(page.getByText(/You ticked it off\. Waiting for/)).toBeVisible();
  // One side alone moves nothing.
  expect(await hasRosterPermission(page)).toBe(true);

  await signInAs(context, inc.email);
  await page.goto(url);
  for (const step of STEPS) {
    await click(page.getByRole("checkbox", { name: step }));
    await expect(page.getByRole("checkbox", { name: step })).toBeChecked();
  }
  await expect(
    page
      .getByText(new RegExp(`Done by ${memberName(inc).split(" ")[0]}`))
      .first(),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Tick off my part" }));
  await expect(
    page.getByText(
      `Hand-over done. ${memberName(inc)} has ${position.name}'s permissions now. ${memberName(out)}'s have ended.`,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "hand-over-done");

  expect(await hasRosterPermission(page)).toBe(true);
  await signInAs(context, out.email);
  expect(await hasRosterPermission(page)).toBe(false);
});

test("Confirm an admin completes the hand-over for an outgoing holder who isn't available, the permissions move the same way, the account warning shows while steps are undone, and it is in the audit log", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({ outgoing: [out], account: true });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, inc);
  const url = await taskUrl(position.id);
  const started = new Date();

  await page.goto(url);
  await click(page.getByRole("button", { name: "Complete it for them" }));
  const confirm = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .first();
  await expect(confirm).toContainText(
    `Complete the hand-over without ${memberName(out)}?`,
  );
  await expect(confirm).toContainText("This is recorded in the audit log.");
  await expect(confirm).toContainText(
    `The account steps aren't all done, so the outgoing holders may still be able to sign in to ${position.account}.`,
  );
  await shot(page, testInfo, "hand-over-complete-for-them");
  await click(confirm.getByRole("button", { name: "Complete hand-over" }));
  await expect(page.getByText(/Hand-over done\./)).toBeVisible();

  await signInAs(context, inc.email);
  expect(await hasRosterPermission(page)).toBe(true);
  await signInAs(context, out.email);
  expect(await hasRosterPermission(page)).toBe(false);

  const { rows } = await getDb().$client.query(
    "select summary from audit_log where at >= $1",
    [started],
  );
  expect(
    rows.some((r: { summary: string }) => /hand-?over/i.test(r.summary)),
    "an audit entry mentions the hand-over",
  ).toBe(true);

  // Members who aren't admins or on the executive board don't get the button.
  await signInAs(context, inc.email);
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Complete it for them" }),
  ).toHaveCount(0);
});

test("Confirm a member who holds the position in both terms isn't listed as outgoing or incoming, is told they keep its permissions, and keeps them when the hand-over completes", async ({
  context,
  page,
}) => {
  const t = tag();
  const keeper = await makeMember({ lastName: `Keep${t}`, signIn: true });
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({ outgoing: [keeper, out] });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, keeper);
  await addNextTermHolder(page, position.url, inc);
  const url = await taskUrl(position.id);

  await page.goto(url);
  await expect(
    page.getByText(
      `${memberName(keeper)} holds ${position.name} in both terms and keeps its permissions.`,
    ),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Complete it for them" }));
  const confirm = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .first();
  await click(confirm.getByRole("button", { name: "Complete hand-over" }));
  await expect(page.getByText(/Hand-over done\./)).toBeVisible();

  await signInAs(context, keeper.email);
  expect(await hasRosterPermission(page)).toBe(true);
  await signInAs(context, inc.email);
  expect(await hasRosterPermission(page)).toBe(true);
  await signInAs(context, out.email);
  expect(await hasRosterPermission(page)).toBe(false);
});

test("Confirm a hand-over leaves the admin role alone: an admin who is an outgoing holder is still an admin after it completes", async ({
  context,
  page,
}) => {
  const t = tag();
  const outAdmin = await makeMember({ lastName: `Adm${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  await getDb().$client.query("insert into admins (member_id) values ($1)", [
    outAdmin.id,
  ]);
  const position = await makePosition({ outgoing: [outAdmin] });
  try {
    await signIn(context, SEEDED.admin);
    await addNextTermHolder(page, position.url, inc);
    await page.goto(await taskUrl(position.id));
    await click(page.getByRole("button", { name: "Complete it for them" }));
    const confirm = page
      .getByRole("dialog")
      .or(page.getByRole("alertdialog"))
      .first();
    await click(confirm.getByRole("button", { name: "Complete hand-over" }));
    await expect(page.getByText(/Hand-over done\./)).toBeVisible();

    const { rows } = await getDb().$client.query(
      "select member_id from admins where member_id = any($1)",
      [[outAdmin.id, inc.id]],
    );
    expect(rows.map((r: { member_id: string }) => r.member_id)).toEqual([
      outAdmin.id,
    ]);
    await signInAs(context, outAdmin.email);
    const res = await page.goto("/groups");
    expect(res?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { name: "Groups and positions" }).first(),
    ).toBeVisible();
  } finally {
    await getDb().$client.query("delete from admins where member_id = $1", [
      outAdmin.id,
    ]);
  }
});

test("Confirm when someone joins and nobody leaves, the one account step is getting the password from who stays, and completing it for them warns of nothing", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeMember({ lastName: `Keep${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({ outgoing: [keeper], account: true });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, keeper);
  await addNextTermHolder(page, position.url, inc);
  const url = await taskUrl(position.id);

  await page.goto(url);
  await click(page.getByRole("button", { name: "Complete it for them" }));
  const confirm = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .first();
  await expect(confirm).toContainText("This is recorded in the audit log.");
  await expect(confirm).not.toContainText("The account steps aren't all done");
  await click(confirm.getByRole("button", { name: "Cancel" }));

  await signInAs(context, inc.email);
  await page.goto("/tasks");
  await expect(
    main(page).getByText("Get the position account first"),
  ).toBeVisible();

  await page.goto(url);
  await expect(
    page.getByText("Get the position account", { exact: true }),
  ).toBeVisible();
  const step = page.getByRole("checkbox", {
    name: `Get the password from ${memberName(keeper)}`,
  });
  await expect(step).toBeVisible();
  await expect(
    main(page).getByText(
      "Then add your own phone to its 2-Step Verification, and leave the others as they are.",
    ),
  ).toBeVisible();
  for (const other of STEPS) {
    await expect(page.getByRole("checkbox", { name: other })).toHaveCount(0);
  }
  await expect(
    page.getByText("First, take over the position account"),
  ).toHaveCount(0);
  await expect(page.getByText("Do these signed in to")).toHaveCount(0);
  const tick = page.getByRole("button", { name: "Tick off my part" });
  await expect(tick).toBeDisabled();
  await expect(
    main(page).getByText("Get the position account first"),
  ).toBeVisible();
  await shot(page, testInfo, "hand-over-nobody-leaves");

  await click(step);
  await expect(step).toBeChecked();
  await expect(tick).toBeEnabled();
});

test("Confirm when someone stays and someone leaves, changing the password says to give the new one to who stays, in person", async ({
  context,
  page,
}) => {
  const t = tag();
  const keeper = await makeMember({ lastName: `Keep${t}`, signIn: true });
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({
    outgoing: [keeper, out],
    account: true,
  });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, keeper);
  await addNextTermHolder(page, position.url, inc);
  const url = await taskUrl(position.id);

  await signInAs(context, inc.email);
  await page.goto(url);
  for (const step of STEPS) {
    await expect(page.getByRole("checkbox", { name: step })).toBeVisible();
  }
  await expect(
    main(page).getByText(
      `Give the new one to ${memberName(keeper)}, in person.`,
    ),
  ).toBeVisible();
});

test("Confirm a hand-over finishes by itself when the last person leaving goes after the incoming holder ticked", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeMember({ lastName: `Keep${t}`, signIn: true });
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({ outgoing: [keeper, out] });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, keeper);
  await addNextTermHolder(page, position.url, inc);
  const url = await taskUrl(position.id);

  await signInAs(context, inc.email);
  await page.goto(url);
  await click(page.getByRole("button", { name: "Tick off my part" }));
  await expect(page.getByText(/You ticked it off\. Waiting for/)).toBeVisible();
  expect(await hasRosterPermission(page)).toBe(false);

  await signInAs(context, SEEDED.admin);
  await page.goto(position.url);
  await click(page.getByRole("button", { name: `Remove ${memberName(out)}` }));
  const confirm = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .first();
  await click(confirm.getByRole("button", { name: "Remove", exact: true }));
  await expect(confirm).toBeHidden();

  await signInAs(context, inc.email);
  await page.goto(url);
  await expect(page.getByText(/Hand-over done\./)).toBeVisible();
  await shot(page, testInfo, "hand-over-finished-by-itself");
  expect(await hasRosterPermission(page)).toBe(true);
});

test("Confirm when the one leaving is removed before the incoming holder ticks, the incoming holder still has all four account steps, and the page speaks of anyone who no longer holds the position", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeMember({ lastName: `Keep${t}`, signIn: true });
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const inc = await makeMember({ lastName: `In${t}`, signIn: true });
  const position = await makePosition({
    outgoing: [keeper, out],
    account: true,
  });
  await signIn(context, SEEDED.admin);
  await addNextTermHolder(page, position.url, keeper);
  await addNextTermHolder(page, position.url, inc);
  const url = await taskUrl(position.id);

  await page.goto(position.url);
  await click(page.getByRole("button", { name: `Remove ${memberName(out)}` }));
  const confirm = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .first();
  await click(confirm.getByRole("button", { name: "Remove", exact: true }));
  await expect(confirm).toBeHidden();

  await page.goto(url);
  await click(page.getByRole("button", { name: "Complete it for them" }));
  await expect(confirm).toContainText(
    `The account steps aren't all done, so someone who no longer holds ${position.name} may still be able to sign in to ${position.account}.`,
  );
  await click(confirm.getByRole("button", { name: "Cancel" }));

  await signInAs(context, inc.email);
  await page.goto(url);
  await expect(
    page.getByText("First, take over the position account"),
  ).toBeVisible();
  for (const step of STEPS) {
    await expect(page.getByRole("checkbox", { name: step })).toBeVisible();
  }
  await expect(
    main(page).getByText(
      `Then anyone who no longer holds ${position.name} can't sign in. Give the new one to ${memberName(keeper)}, in person.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Tick off my part" }),
  ).toBeDisabled();
  await expect(
    main(page).getByText("Finish the account steps first."),
  ).toBeVisible();
  await shot(page, testInfo, "hand-over-leaver-removed");
});
