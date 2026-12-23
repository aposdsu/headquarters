import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { rolePermissions, roles } from "../../server/db/schema.ts";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makePoster, newButton, textBox } from "./announcements-helpers";
import {
  answerDiscard,
  back,
  discardQuestion,
  expectNoDialog,
} from "./discard-helpers";
import { requirement } from "./form-errors-helpers";
import {
  atPath,
  expectLeaveQuestion,
  followLinkAway,
  keepEditing,
  leave,
  leaveQuestion,
  textbox,
  typeInto,
} from "./leaving-helpers";
import {
  cell,
  officerWith,
  row,
  signInAndOpen,
  startEditing,
} from "./officer-table-helpers";
import { makeAccountType, makeMember, tag } from "./roster-helpers";
import { openSearch, result } from "./search-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import {
  makeChanger,
  makeWithPassword,
  newAddress,
} from "./sign-in-email-change-helpers";
import { asksBeforeLeaving, recordDialogs } from "./sign-out-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { makeFormTask, makeOfficer, newAudience } from "./task-forms-helpers";

// Leaving a form with something unsaved: by a link, by the browser's Back, by
// closing the tab and by search. Nothing here saves a setting the whole chapter
// shares; the specs that do are in leaving-forms.alone.spec.ts.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const nameField = (page: Page) => textbox(page, "Name");

const dropRole = (name: string) =>
  getDb().delete(roles).where(eq(roles.name, name));

/** By links, so that Back has somewhere to go inside the app. */
async function openNewRole(page: Page) {
  await page.goto("/permissions");
  await pressNewRole(page);
}

async function pressNewRole(page: Page) {
  await click(control(main(page), "New role").first());
  await atPath(page, "/permissions/roles/new");
  await expect(nameField(page)).toBeVisible();
}

const pressCancel = (page: Page) =>
  click(
    page
      .getByRole("button", { name: "Cancel", exact: true })
      .or(page.getByRole("link", { name: "Cancel", exact: true }))
      .filter({ visible: true })
      .first(),
  );

type CancelForm = { field: Locator; list: string };

/** Closes the tab as a person would, and stays when the browser asks. */
async function expectClosingAsks(page: Page) {
  const asked = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.dismiss();
  expect(page.isClosed()).toBe(false);
}

test("Confirm a new role with a name typed asks before a menu link, Back or closing the tab, Keep editing keeps the name and Leave goes where it was asked to", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await openNewRole(page);
  const address = page.url();
  const typed = `Unsaved role ${tag()}`;
  await typeInto(nameField(page), typed);
  const stillThere = async () => {
    await expect(page).toHaveURL(address);
    await expect(nameField(page)).toHaveValue(typed);
  };

  await followLinkAway(page);
  await expectLeaveQuestion(page);
  await shot(page, testInfo, "leave-by-a-link");
  await keepEditing(page);
  await stillThere();

  await back(page);
  await expectLeaveQuestion(page);
  await expect(page).toHaveURL(address);
  await shot(page, testInfo, "leave-by-back");
  await keepEditing(page);
  await stillThere();

  await expectClosingAsks(page);
  await stillThere();

  const target = await followLinkAway(page);
  await leave(page);
  await atPath(page, target);
  await expectNoDialog(page);

  await openNewRole(page);
  await typeInto(nameField(page), typed);
  await back(page);
  await leave(page);
  await atPath(page, "/permissions");
  await expectNoDialog(page);

  // What was left behind doesn't hold up the page that's open now.
  const asked = recordDialogs(page);
  await page.reload();
  expect(asked).toEqual([]);
});

const CANCELLED: [
  string,
  (page: Page, context: BrowserContext) => Promise<CancelForm>,
][] = [
  [
    "a new role",
    async (page, context) => {
      await signIn(context, SEEDED.admin);
      await openNewRole(page);
      return { field: nameField(page), list: "/permissions" };
    },
  ],
  [
    "Edit profile",
    async (page, context) => {
      const me = await makeMember({ lastName: `Cancel${tag()}`, signIn: true });
      await signIn(context, me.email);
      await page.goto(`/members/${me.id}/edit`);
      return {
        field: textbox(page, "First name"),
        list: `/members/${me.id}`,
      };
    },
  ],
];

for (const [form, open] of CANCELLED) {
  test(`Confirm Cancel on ${form} with something typed asks, Keep editing stays and Leave goes where Cancel does`, async ({
    context,
    page,
  }) => {
    const { field, list } = await open(page, context);
    await typeInto(field, "Unsaved");
    const address = page.url();

    await pressCancel(page);
    await keepEditing(page);
    await expect(page).toHaveURL(address);
    await expect(field).toHaveValue("Unsaved");

    await pressCancel(page);
    await leave(page);
    await atPath(page, list);
  });
}

test("Confirm a role never asks while nothing is changed, or once what was changed is put back as it was, by a link, Back or closing the tab", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const name = `Untouched ${tag()}`;
  const [role] = await getDb()
    .insert(roles)
    .values({ name })
    .returning({ id: roles.id });
  await getDb()
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "share-calendars" });
  try {
    const open = async () => {
      await click(
        main(page).getByRole("link", { name: new RegExp(`^${name}`) }),
      );
      await atPath(page, `/permissions/roles/${role!.id}`);
      await expect(nameField(page)).toHaveValue(name);
    };
    const putBack = async () => {
      await typeInto(nameField(page), `${name} changed`);
      await nameField(page).fill(name);
      const box = page.getByRole("checkbox", { name: /^Close events/ });
      await click(box);
      await click(box);
      await expect(box).not.toBeChecked();
    };
    const wayOutIsFree = async () => {
      expect(await asksBeforeLeaving(page)).toBe(false);
      await back(page);
      await atPath(page, "/permissions");
      await expectNoDialog(page);
    };

    await page.goto("/permissions");
    await open();
    await click(nameField(page));
    await wayOutIsFree();

    await open();
    await putBack();
    await wayOutIsFree();

    await open();
    const untouched = await followLinkAway(page);
    await atPath(page, untouched);
    await expectNoDialog(page);

    await page.goto("/permissions");
    await open();
    await putBack();
    const target = await followLinkAway(page);
    await atPath(page, target);
    await expectNoDialog(page);

    // The same form does ask once a change stays.
    await page.goto("/permissions");
    await open();
    await typeInto(nameField(page), `${name} changed`);
    expect(await asksBeforeLeaving(page)).toBe(true);
    await followLinkAway(page);
    await expectLeaveQuestion(page);
  } finally {
    await dropRole(name);
  }
});

test("Confirm a new role that was saved never asks, on the page it goes to or back on the form, and leaving that form again", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const name = `Saved role ${tag()}`;
  try {
    await openNewRole(page);
    await typeInto(nameField(page), name);
    await click(page.getByRole("checkbox", { name: /^Edit all calendars/ }));
    expect(await asksBeforeLeaving(page)).toBe(true);
    await click(page.getByRole("button", { name: "Create role", exact: true }));
    await atPath(page, "/permissions");
    await expectNoDialog(page);
    expect(await asksBeforeLeaving(page)).toBe(false);

    await back(page);
    await atPath(page, "/permissions/roles/new");
    await expect(nameField(page)).toBeVisible();
    expect(await asksBeforeLeaving(page)).toBe(false);
    const target = await followLinkAway(page);
    await atPath(page, target);
    await expectNoDialog(page);
  } finally {
    await dropRole(name);
  }
});

/** Opens a form, changes one thing, and returns how to see the change is there. */
type Form = (
  page: Page,
  context: BrowserContext,
) => Promise<() => Promise<unknown>>;

/** A form that's changed by typing into one of its fields. */
const typing =
  (
    path: string,
    field: string | RegExp,
    email: string = SEEDED.admin,
    value = `Unsaved ${tag()}`,
  ): Form =>
  async (page, context) => {
    await signIn(context, email);
    await page.goto(path);
    await typeInto(textbox(page, field), value);
    return () => expect(textbox(page, field)).toHaveValue(value);
  };

/** A form that's changed by ticking or unticking one of its boxes. */
const ticking =
  (path: string, name: string | RegExp): Form =>
  async (page, context) => {
    await signIn(context, SEEDED.admin);
    await page.goto(path);
    const box = page.getByRole("checkbox", { name });
    const was = await box.isChecked();
    await click(box);
    return () => expect(box).toBeChecked({ checked: !was });
  };

const CHAPTER = "/settings/chapter";

const FORMS: [string, Form][] = [
  ["a new task", typing("/tasks/new", "Title")],
  [
    "a task's form editor",
    async (page, context) => {
      const officer = await makeOfficer();
      const { member } = await newAudience();
      const task = await makeFormTask({
        officer,
        members: [member],
        questions: [{ kind: "short", label: "Full name" }],
      });
      await signIn(context, officer.email);
      await page.goto(`/tasks/${task.id}/form`);
      await click(
        page.getByRole("button", { name: "Add question", exact: true }),
      );
      const added = page.getByRole("region", {
        name: "Question 2",
        exact: true,
      });
      const title = added.getByRole("textbox", {
        name: "Question",
        exact: true,
      });
      await typeInto(title, "Phone number");
      return () => expect(title).toHaveValue("Phone number");
    },
  ],
  ["a new role", typing("/permissions/roles/new", "Name")],
  [
    "a grant",
    async (page, context) => {
      await signIn(context, SEEDED.admin);
      await page.goto("/permissions/grants/new");
      const role = page.getByRole("combobox", { name: "Role", exact: true });
      await role.selectOption({ label: "Event organiser" });
      return () =>
        expect(role.locator("option:checked")).toHaveText("Event organiser");
    },
  ],
  [
    "Edit profile",
    async (page, context) => {
      const me = await makeMember({ lastName: `Own${tag()}`, signIn: true });
      await signIn(context, me.email);
      await page.goto(`/members/${me.id}/edit`);
      const preferred = textbox(page, /^Preferred first name/);
      await typeInto(preferred, "Patty");
      return () => expect(preferred).toHaveValue("Patty");
    },
  ],
  ["General settings", typing(`${CHAPTER}/general`, /^Address for replies/)],
  ["Check-in settings", ticking(`${CHAPTER}/check-in`, "Send a photo")],
  [
    "Events settings",
    ticking(`${CHAPTER}/events`, /Events can be cancelled after they start/),
  ],
  ["Money settings", typing(`${CHAPTER}/money`, "Venmo account")],
  [
    "Treasurer and President",
    async (page, context) => {
      await signIn(context, SEEDED.admin);
      await page.goto(`${CHAPTER}/positions`);
      const treasurer = page.getByRole("combobox", { name: /^Treasurer/ });
      const now = await treasurer.inputValue();
      const values = await treasurer
        .locator("option")
        .evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
      const other = values.find((value) => value && value !== now)!;
      await treasurer.selectOption(other);
      return () => expect(treasurer).toHaveValue(other);
    },
  ],
  ["a new account type", typing(`${CHAPTER}/account-types/new`, "Name")],
  [
    "Graduation order",
    async (page, context) => {
      const type = await makeAccountType(`Leaving type ${tag()}`);
      await signIn(context, SEEDED.admin);
      await page.goto(`${CHAPTER}/account-types`);
      await click(
        page.getByRole("button", {
          name: "Add an account type",
          exact: true,
        }),
      );
      await click(page.getByRole("menuitem", { name: type.name, exact: true }));
      const added = page.getByRole("button", {
        name: `Remove ${type.name} from the graduation order`,
        exact: true,
      });
      await expect(added).toBeVisible();
      return () => expect(added).toBeVisible();
    },
  ],
  ["a new profile field", typing(`${CHAPTER}/profile-fields/new`, "Name")],
  ["a new calendar", typing(`${CHAPTER}/calendars/new`, "Name")],
  ["a new term", typing(`${CHAPTER}/terms/new`, "Name")],
  ["adding a member", typing("/members/new", "First name")],
  [
    "a term's dues",
    async (page, context) => {
      await signIn(context, SEEDED.treasurer);
      await page.goto("/money/dues/fall-2026");
      const due = page.getByLabel("Due date", { exact: true });
      await typeInto(due, "2099-03-19");
      return () => expect(due).toHaveValue("2099-03-19");
    },
  ],
];

/** A form reached by one full load, and its own link for opening it again. */
type Reopened = {
  form: string;
  path: string;
  field: string;
  /** The menu link that leaves it, which leads to where its own link is. */
  away: string;
  awayPath: string;
  open: (page: Page) => Promise<void>;
  again: (page: Page) => Promise<void>;
};

const MONEY = `${CHAPTER}/money`;

const REOPENED: Reopened[] = [
  {
    form: "a new role",
    path: "/permissions/roles/new",
    field: "Name",
    away: "Permissions",
    awayPath: "/permissions",
    open: openNewRole,
    again: pressNewRole,
  },
  {
    form: "Money settings",
    path: MONEY,
    field: "Venmo account",
    away: "Settings",
    awayPath: "/settings",
    open: async (page) => {
      await page.goto(MONEY);
    },
    again: async (page) => {
      await click(
        page.locator(`a[href="${MONEY}"]`).filter({ visible: true }).first(),
      );
      await atPath(page, MONEY);
    },
  },
];

for (const { form, path, field, away, awayPath, open, again } of REOPENED) {
  test(`Confirm ${form} opened again by its link shows what's saved, not what was left behind, while Back finds what was typed`, async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.admin);
    await open(page);
    const input = textbox(page, field);
    const saved = await input.inputValue();
    const typed = `left-${tag()}`;
    const leaveByLink = async () => {
      expect(await followLinkAway(page, away)).toBe(awayPath);
      await leave(page);
      await atPath(page, awayPath);
    };

    await typeInto(input, typed);
    await leaveByLink();
    await back(page);
    await atPath(page, path);
    await expect(input).toHaveValue(typed);

    await leaveByLink();
    await again(page);
    await expect(input).toHaveValue(saved);
    await shot(page, testInfo, "opened-again-by-its-link");
    expect(await asksBeforeLeaving(page)).toBe(false);
    await followLinkAway(page, away);
    await atPath(page, awayPath);
    await expectNoDialog(page);
  });
}

for (const [form, open] of FORMS) {
  test(`Confirm a menu link asks before leaving ${form} with something changed`, async ({
    context,
    page,
  }) => {
    const stillChanged = await open(page, context);
    const address = page.url();
    await followLinkAway(page);
    await keepEditing(page);
    await expect(page).toHaveURL(address);
    await stillChanged();
  });
}

test("Confirm a menu link asks before leaving the system admin's upload settings with something changed", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await asSystemAdmin(page, async () => {
    await page.goto("/system/settings/uploads");
    const images = page
      .getByRole("spinbutton", { name: /^Images/ })
      .or(page.getByRole("textbox", { name: /^Images/ }));
    const typed = (await images.inputValue()) === "3" ? "4" : "3";
    await typeInto(images, typed);
    const address = page.url();
    await followLinkAway(page, "System");
    await keepEditing(page);
    await expect(page).toHaveURL(address);
    await expect(images).toHaveValue(typed);
  });
});

test("Confirm Back asks before leaving a new event with a title typed, and Leave goes back to Events", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  await click(
    control(main(page), "New event").filter({ visible: true }).first(),
  );
  await atPath(page, "/events/new");
  const title = textbox(page, "Title");
  await typeInto(title, "Unsaved event");
  const address = page.url();

  await back(page);
  await keepEditing(page);
  await expect(page).toHaveURL(address);
  await expect(title).toHaveValue("Unsaved event");

  await back(page);
  await leave(page);
  await atPath(page, "/events");
});

test("Confirm Back asks before leaving a new announcement with something typed, and Leave goes back to Manage announcements", async ({
  context,
  page,
}) => {
  const poster = await makePoster();
  await signIn(context, poster.email);
  await page.goto("/announcements/manage");
  await click(newButton(page).first());
  await typeInto(textBox(page), "Unsaved words");
  const address = page.url();

  await back(page);
  await keepEditing(page);
  await expect(page).toHaveURL(address);
  await expect(textBox(page)).toHaveValue("Unsaved words");

  await back(page);
  await leave(page);
  await atPath(page, "/announcements/manage");
});

for (const [form, path, email] of [
  ["a new requirement", "/requirements/new", SEEDED.exec],
  ["a new store item", "/store/new", SEEDED.admin],
] as const) {
  test(`Confirm a menu link asks before leaving ${form} with a name typed, and Leave goes where the link goes`, async ({
    context,
    page,
  }) => {
    await signIn(context, email);
    await page.goto(path);
    await typeInto(nameField(page), "Unsaved");
    await followLinkAway(page);
    await keepEditing(page);
    await atPath(page, path);
    await expect(nameField(page)).toHaveValue("Unsaved");

    const target = await followLinkAway(page);
    await leave(page);
    await atPath(page, target);
  });
}

test("Confirm Back over a dialog with something typed, on a changed form, asks only the dialog's Discard changes?, and Back asks about the form once the dialog is gone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeChanger(t);
  const member = await makeWithPassword(`Both${t}`);
  await signIn(context, officer.email);
  await page.goto(`/members/${member.id}`);
  await click(control(main(page), "Edit profile").first());
  await atPath(page, `/members/${member.id}/edit`);
  const preferred = textbox(page, /^Preferred first name/);
  await typeInto(preferred, "Patty");
  const address = page.url();

  await click(control(page, "Change sign-in email"));
  const email = page
    .getByRole("dialog")
    .getByRole("textbox", { name: "New email", exact: true });
  const typed = newAddress();
  await typeInto(email, typed);

  await back(page);
  await expect(discardQuestion(page)).toBeVisible();
  await expect(leaveQuestion(page)).toHaveCount(0);
  await shot(page, testInfo, "only-the-dialog-asks");
  await answerDiscard(page, "Keep editing");
  await expect(email).toHaveValue(typed);
  await expect(page).toHaveURL(address);

  await back(page);
  await expect(discardQuestion(page)).toBeVisible();
  await expect(leaveQuestion(page)).toHaveCount(0);
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await expect(page).toHaveURL(address);
  await expect(preferred).toHaveValue("Patty");

  await back(page);
  await leave(page);
  await atPath(page, `/members/${member.id}`);
});

test("Confirm choosing a search result with a form changed asks first, Keep editing staying and Leave opening the result", async ({
  context,
  page,
}) => {
  test.skip(
    isPhone(page),
    "A phone's form page has a way back in place of the menu button, so it has no search.",
  );
  await signIn(context, SEEDED.admin);
  await page.goto("/permissions/roles/new");
  await typeInto(nameField(page), "Unsaved role");
  const choose = async () => {
    const field = await openSearch(page);
    await field.fill("leaderboards");
    await click(result(page, /Leaderboards.*Chapter/));
  };

  await choose();
  await expectLeaveQuestion(page);
  await click(
    leaveQuestion(page).getByRole("button", {
      name: "Keep editing",
      exact: true,
    }),
  );
  await expect(leaveQuestion(page)).toHaveCount(0);
  // Search itself may still be open over the form.
  await page.keyboard.press("Escape");
  await expectNoDialog(page);
  await atPath(page, "/permissions/roles/new");
  await expect(nameField(page)).toHaveValue("Unsaved role");

  await choose();
  await leave(page);
  await atPath(page, "/leaderboards");
});

test("Confirm a requirement that was saved doesn't ask when Back returns to its form and a link leaves it, and asks once something is changed there", async ({
  context,
  page,
}) => {
  const made = await requirement();
  await signIn(context, SEEDED.exec);
  await page.goto(made.path);
  await click(control(page, "Edit").filter({ visible: true }).first());
  await atPath(page, `${made.path}/edit`);
  const renamed = `Renamed ${tag()}`;
  await typeInto(nameField(page), renamed);
  await click(
    page
      .getByRole("button", { name: "Save changes", exact: true })
      .filter({ visible: true }),
  );
  await atPath(page, made.path);
  await expectNoDialog(page);

  await back(page);
  await atPath(page, `${made.path}/edit`);
  await expect(nameField(page)).toHaveValue(renamed);
  expect(await asksBeforeLeaving(page)).toBe(false);
  const target = await followLinkAway(page);
  await atPath(page, target);
  await expectNoDialog(page);

  await back(page);
  await atPath(page, `${made.path}/edit`);
  await typeInto(nameField(page), `${renamed} again`);
  await followLinkAway(page);
  await expectLeaveQuestion(page);
});

test("Confirm the system admin's two-step sign-in settings ask before a link or Cancel once a choice is changed, and Leave from Cancel goes to the settings", async ({
  page,
}) => {
  test.skip(
    !switchOn("two-step-sign-in"),
    "The form can't be changed while two-step sign-in is switched off.",
  );
  test.setTimeout(120_000);
  await asSystemAdmin(page, async () => {
    await page.goto("/system/settings/two-step");
    const byEmail = page.getByRole("checkbox", {
      name: /^A code sent by email/,
    });
    const was = await byEmail.isChecked();
    await click(byEmail);
    const stillChanged = () => expect(byEmail).toBeChecked({ checked: !was });
    const address = page.url();

    await followLinkAway(page, "System");
    await keepEditing(page);
    await expect(page).toHaveURL(address);
    await stillChanged();

    await pressCancel(page);
    await keepEditing(page);
    await expect(page).toHaveURL(address);
    await stillChanged();

    await pressCancel(page);
    await leave(page);
    await atPath(page, "/system/settings");
  });
});

const keepEditingButton = (page: Page) =>
  leaveQuestion(page).getByRole("button", {
    name: "Keep editing",
    exact: true,
  });

test("Confirm after Keep editing, or Escape, focus is back on the link that was pressed", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await openNewRole(page);
  await typeInto(nameField(page), "Unsaved role");
  // A phone's form page has the app bar's way back in place of the menu.
  const link = isPhone(page)
    ? page.getByRole("banner").getByRole("link").first()
    : page
        .getByRole("link", { name: "Members", exact: true })
        .filter({ visible: true })
        .first();

  await link.press("Enter");
  await expectLeaveQuestion(page);
  await keepEditingButton(page).press("Enter");
  await expect(leaveQuestion(page)).toHaveCount(0);
  await expect(link).toBeFocused();

  await link.press("Enter");
  await expectLeaveQuestion(page);
  await page.keyboard.press("Escape");
  await expect(leaveQuestion(page)).toHaveCount(0);
  await expect(link).toBeFocused();
});

test("Confirm after Back and then Keep editing, or Escape, focus is back in the field that had it", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await openNewRole(page);
  await typeInto(nameField(page), "Unsaved role");

  await back(page);
  await expectLeaveQuestion(page);
  await keepEditingButton(page).press("Enter");
  await expect(leaveQuestion(page)).toHaveCount(0);
  await expect(nameField(page)).toBeFocused();

  // The Enter above is what lets the browser stop this second Back.
  await back(page);
  await expectLeaveQuestion(page);
  await page.keyboard.press("Escape");
  await expect(leaveQuestion(page)).toHaveCount(0);
  await expect(nameField(page)).toBeFocused();
});

test("Confirm View profile in a row's menu asks first while the Membership table has an unsaved change", async ({
  page,
}) => {
  test.skip(isPhone(page), "A phone has no table to edit.");
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const pat = await makeMember({ lastName: `Menu${t}` });
  const name = `Pat Menu${t}`;
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const phone = (await cell(page, name, "Phone")).getByRole("textbox");
  await phone.fill("619-555-0199");
  await page.keyboard.press("Tab");
  await expect(page.getByText("1 unsaved change").first()).toBeVisible();

  const more = row(page, name).getByRole("button", {
    name: `More for ${name}`,
    exact: true,
  });
  const question = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: "Leave without saving?" });
  const choose = async () => {
    await click(more);
    await click(
      page.getByRole("menuitem", { name: "View profile", exact: true }),
    );
    await expect(question).toContainText("1 change will be lost.");
  };

  await choose();
  await click(question.getByRole("button", { name: "Stay", exact: true }));
  await expect(question).toHaveCount(0);
  await expect(phone).toHaveValue("619-555-0199");
  await expect(more).toBeFocused();

  await choose();
  await click(question.getByRole("button", { name: "Leave", exact: true }));
  await atPath(page, `/members/${pat.id}`);
});

test("Confirm someone else's change to a calendar, once it shows on the form gone back to, doesn't count as unsaved", async ({
  context,
  page,
}) => {
  const t = tag();
  const { $client } = getDb();
  const name = `Leaving calendar ${t}`;
  const { rows } = await $client.query(
    "insert into calendars (name, color) values ($1, 'blue') returning id",
    [name],
  );
  const id = (rows[0] as { id: string }).id;
  const list = "/settings/chapter/calendars";
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(list);
    await click(main(page).getByRole("link", { name: new RegExp(t) }));
    await atPath(page, `${list}/${id}`);
    await expect(nameField(page)).toHaveValue(name);
    await click(nameField(page));
    await pressCancel(page);
    await atPath(page, list);

    const theirs = `Their calendar ${t}`;
    await $client.query("update calendars set name = $2 where id = $1", [
      id,
      theirs,
    ]);
    // Back finds the form that was left, still as it was.
    await back(page);
    await atPath(page, `${list}/${id}`);
    await expect(nameField(page)).toHaveValue(name);

    // Saving another field brings their name onto this form.
    await click(
      page
        .getByRole("radiogroup", { name: "Color", exact: true })
        .getByRole("radio", { checked: false })
        .first(),
    );
    await click(
      page
        .getByRole("button", { name: "Save changes", exact: true })
        .filter({ visible: true }),
    );
    await expect(nameField(page)).toHaveValue(theirs);
    await expect.poll(() => asksBeforeLeaving(page)).toBe(false);
    await pressCancel(page);
    await atPath(page, list);
    await expectNoDialog(page);
  } finally {
    await $client.query("delete from calendars where id = $1", [id]);
  }
});
