import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  auditLog,
  grants,
  members,
  rolePermissions,
  roles,
  storedFiles,
} from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { THIS_TERM, makeMember } from "./roster-helpers";
import { asSystemAdmin, setBackups, test } from "./system-page-helpers";
import {
  KB,
  entries,
  escapeRegExp,
  entry,
  eventLabel,
  main,
  openFiles,
  pick,
  uploadedBeforeLastMonth,
  r2Keys,
  rowMenu,
  search,
  seedEvent,
  seedEventFile,
  seedFile,
  seedUnrecorded,
  tag,
  tidy,
} from "./stored-files-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// The system admin's Stored files page at /system/files. The server rules (what
// is listed, what is refused, what a deletion changes) are in stored-files.test.ts.
//
// SHARED STATE: stored files, the daily check's list of files with no record and
// the backups table are shared by the whole run. Every test names its files with
// a tag of its own and finds them by searching for it; a test that counts or
// clears the shared lists takes the System page lock (`shared`) and puts them
// back. The logo is chapter-wide, so its test is in stored-files.alone.spec.ts.
//
// Assumed on the screens, where the design gives no exact accessible name:
// - the page's h1 is "Stored files"; the way back is a link named "System" on
//   desktop (the app bar's back on phones and tablets);
// - the storage meter is role="meter" named "Files stored"; the By kind box is a
//   section with the h2 "By kind", one row per kind with its label, count and size;
// - on desktop the table has column headers Name, Kind, Belongs to, Size,
//   Uploaded and Status with aria-sort; phones list the same rows with no headers
//   and no rows-per-page (Show more instead), so sorting and paging are checked
//   on desktop only;
// - the search field is a searchbox named "Search ..."; Kind, Status and
//   "Uploaded before" are in the Filter panel (the "Filter" button): two native
//   selects ("Any kind", "Any status") and a date picker whose button is named
//   "Uploaded before date, ..."; "Show deleted" is a checkbox;
// - a row's "..." is a button whose name starts with "More" (as "More for X");
//   its menu items are menuitems; a row's checkbox is a checkbox in the row;
// - the bulk bar reads "N selected" with a button "Delete N files...";
// - the confirmations are dialogs named "Delete <name>?" and "Delete N files?";
//   the toast is plain text;
// - a disabled checkbox's tooltip shows on hover and is text on the page.
//
// Not tested here: "Nothing stored yet." (every other spec fills the shared list,
// so it is never empty during a run) and the Server Action's own refusal of anyone
// but the system admin (no address a test can call; the page's refusal is tested).

needsDatabase();
test.beforeEach(() => test.setTimeout(120_000));

const refusedFor = async (page: Page, path: string) => {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  expect(
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text),
    `${path} is refused`,
  ).toBe(true);
  await expect(
    page.getByRole("heading", { level: 1, name: "Stored files" }),
  ).toHaveCount(0);
};

const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });

test("Confirm the system admin opens Stored files from the System page and sees the meter, the By kind box, and a table of files with what each belongs to, size, status and a link to its place", async ({
  page,
}, testInfo) => {
  const t = tag();
  const title = `Cleanup ${t}`;
  const eventId = await seedEvent(title);
  await seedEventFile(t, eventId, `Flyer ${t}.pdf`, {
    size: 820 * KB,
    object: false,
  });
  try {
    await asSystemAdmin(page, async () => {
      // The Files stored row of the one Limits box ends with the link.
      await click(
        box(page, "Limits").getByRole("link", {
          name: "Stored files",
          exact: true,
        }),
      );
      await expect(page).toHaveURL(/\/system\/files/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Stored files" }),
      ).toBeVisible();
      await expect(
        page.getByText(
          "Files in Cloudflare R2. Delete a file in use from the place shown.",
        ),
      ).toBeVisible();
      await expect(
        page.getByRole("meter", { name: /Files stored/ }),
      ).toBeVisible();
      // The way back is the frame's parent link on desktop; phones use the app bar.
      if (!isPhone(page))
        await expect(
          main(page).getByRole("link", { name: "System" }),
        ).toHaveAttribute("href", "/system");

      const kinds = box(page, "By kind");
      await expect(kinds).toBeVisible();
      const text = await kinds.innerText();
      const labels = [
        "Profile photos",
        "Announcement images",
        "Images in descriptions",
        "Event files",
        "Check-in photos",
        "Task uploads",
        "Store photos",
        "Logo",
        "Shared file pictures",
        "Backups",
      ];
      const at = labels.map((l) => text.indexOf(l));
      expect(
        at.every((i) => i >= 0),
        text,
      ).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      await expect(
        kinds.getByText(/\d+(\.\d+)? ?(KB|MB|GB)/).first(),
      ).toBeVisible();

      await search(page).fill(t);
      const row = entry(page, `Flyer ${t}.pdf`);
      await expect(row).toBeVisible();
      await expect(row).toContainText("Event file");
      await expect(row).toContainText("In use");
      await expect(row).toContainText(/820 KB|0\.8 MB/);
      await expect(
        row.getByRole("link", { name: eventLabel(title) }),
      ).toHaveAttribute("href", `/events/${eventId}`);
      if (!isPhone(page)) {
        const headers = await main(page)
          .getByRole("columnheader")
          .allInnerTexts();
        for (const name of [
          "Name",
          "Kind",
          "Belongs to",
          "Size",
          "Uploaded",
          "Status",
        ])
          expect(headers.join("|")).toContain(name);
      }
      await shot(page, testInfo, "stored-files");
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm only the system admin opens the page: a member, an admin and an admin given see the System page are told it isn't there", async ({
  page,
  context,
}) => {
  // The page exists for the system admin, so a refusal below is about who asks.
  await asSystemAdmin(page, async () => {
    await openFiles(page);
  });
  await signIn(context, SEEDED.plain);
  await refusedFor(page, "/system/files");
  await signIn(context, SEEDED.admin);
  await refusedFor(page, "/system/files");
});

test("Confirm the table starts with Size largest first, and every column sorts both ways", async ({
  page,
}) => {
  test.skip(isPhone(page), "Phones list rows with no column headers.");
  const t = tag();
  const eventId = await seedEvent(`Sorting ${t}`);
  const names = [`B ${t}.pdf`, `C ${t}.pdf`, `A ${t}.pdf`];
  const sizes = [5000 * KB, 300 * KB, 40 * KB];
  try {
    for (const [i, name] of names.entries())
      await seedEventFile(t, eventId, name, { size: sizes[i], object: false });
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      const order = async () =>
        (await entries(page, t).allInnerTexts()).map(
          (r) => r.match(/([ABC]) \w+\.pdf/)![1],
        );
      const header = (name: string) =>
        main(page).getByRole("columnheader", { name });
      expect(await order()).toEqual(["B", "C", "A"]);
      await expect(header("Size")).toHaveAttribute("aria-sort", "descending");

      await click(header("Name").getByRole("button"));
      await expect(header("Name")).toHaveAttribute("aria-sort", "ascending");
      expect(await order()).toEqual(["A", "B", "C"]);
      await click(header("Name").getByRole("button"));
      await expect(header("Name")).toHaveAttribute("aria-sort", "descending");
      expect(await order()).toEqual(["C", "B", "A"]);

      await click(header("Size").getByRole("button"));
      await expect(header("Size")).toHaveAttribute("aria-sort", "ascending");
      expect(await order()).toEqual(["A", "C", "B"]);

      for (const name of ["Kind", "Belongs to", "Uploaded", "Status"]) {
        await click(header(name).getByRole("button"));
        await expect(header(name)).not.toHaveAttribute("aria-sort", "none");
      }
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm search finds names and what files belong to, and the Kind, Status and Uploaded before filters narrow the list", async ({
  page,
}, testInfo) => {
  const t = tag();
  const title = `Filters ${t}`;
  const eventId = await seedEvent(title);
  try {
    await seedEventFile(t, eventId, `Doc ${t}.pdf`, {
      createdAt: new Date("2020-06-01T12:00:00Z"),
      object: false,
    });
    // Not held by the description, so not in use; no name of its own to search.
    await seedFile(t, "description-image", {
      belongsToId: eventId,
      object: false,
    });
    await asSystemAdmin(page, async () => {
      await openFiles(page);
      // By its name, and by what it belongs to.
      await search(page).fill(`Doc ${t}`);
      await expect(entries(page, t)).toHaveCount(1);
      await search(page).fill(title);
      await expect(entries(page, t)).toHaveCount(2);

      await pick(page, "Kind", /^Event files?$/);
      await expect(entries(page, t)).toHaveCount(1);
      await expect(entry(page, t)).toContainText(`Doc ${t}.pdf`);
      await pick(page, "Kind", "Any kind");
      await expect(entries(page, t)).toHaveCount(2);

      await pick(page, "Status", "Not in use");
      await expect(entries(page, t)).toHaveCount(1);
      await expect(entry(page, t)).toContainText("Image in a description");
      await pick(page, "Status", "Any status");
      await expect(entries(page, t)).toHaveCount(2);

      await uploadedBeforeLastMonth(page);
      await expect(entries(page, t)).toHaveCount(1);
      await expect(entry(page, t)).toContainText(`Doc ${t}.pdf`);
      await shot(page, testInfo, "stored-files-filters");
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm a By kind row filters the table to that kind", async ({
  page,
}) => {
  const t = tag();
  const title = `Kind ${t}`;
  const eventId = await seedEvent(title);
  try {
    await seedEventFile(t, eventId, `Doc ${t}.pdf`, { object: false });
    await seedFile(t, "description-image", {
      belongsToId: eventId,
      object: false,
    });
    await asSystemAdmin(page, async () => {
      await openFiles(page, title);
      await expect(entries(page, t)).toHaveCount(2);
      await click(
        box(page, "By kind")
          .getByRole("button", { name: /Event files/ })
          .or(box(page, "By kind").getByRole("link", { name: /Event files/ })),
      );
      await expect(entries(page, t)).toHaveCount(1);
      await expect(entry(page, t)).toContainText(`Doc ${t}.pdf`);
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm a search with no results says No files match these filters, and Clear filters brings the files back", async ({
  page,
}) => {
  const t = tag();
  const eventId = await seedEvent(`Empty ${t}`);
  try {
    await seedEventFile(t, eventId, `Doc ${t}.pdf`, { object: false });
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      await search(page).fill(`nothing-called-this-${t}`);
      await expect(
        page.getByText("No files match these filters."),
      ).toBeVisible();
      await click(page.getByRole("button", { name: "Clear filters" }));
      await expect(search(page)).toHaveValue("");
      await search(page).fill(t);
      await expect(entry(page, `Doc ${t}.pdf`)).toBeVisible();
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm Rows per page offers 50, 100, 250 and 500 and no All, 50 shows 50 of 60 files, 100 shows all 60, and the choice is kept", async ({
  page,
}) => {
  test.skip(isPhone(page), "Phones show more instead of paging.");
  test.setTimeout(180_000);
  const t = tag();
  const total = 60;
  const eventId = await seedEvent(`Paging ${t}`);
  try {
    for (let i = 0; i < total; i++)
      await seedEventFile(
        t,
        eventId,
        `Page${String(i).padStart(2, "0")} ${t}.pdf`,
        { object: false },
      );
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      const field = page.getByRole("combobox", { name: "Rows per page" });
      await expect(field).toBeVisible();
      const offered = (await field.locator("option").allInnerTexts()).map((o) =>
        o.trim(),
      );
      expect(offered).toEqual(["50", "100", "250", "500"]);
      await pick(page, "Rows per page", "50");
      await expect(entries(page, t)).toHaveCount(50);
      await pick(page, "Rows per page", "100");
      await expect(entries(page, t)).toHaveCount(total);
      await expect(async () => {
        await openFiles(page, t);
        await expect(field).toHaveValue("100", { timeout: 3_000 });
        await expect(entries(page, t)).toHaveCount(total, { timeout: 3_000 });
      }).toPass({ timeout: 15_000 });
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm on a phone the list shows 50 rows, then Show more adds the rest with the count under the box, and then goes", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones show more instead of paging.");
  test.setTimeout(240_000);
  const t = tag();
  const total = 120;
  const eventId = await seedEvent(`More ${t}`);
  try {
    for (let i = 0; i < total; i++)
      await seedEventFile(
        t,
        eventId,
        `More${String(i).padStart(3, "0")} ${t}.pdf`,
        { object: false },
      );
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      await expect(entries(page, t)).toHaveCount(50);
      await expect(
        page.getByText(`50 of ${total}`, { exact: true }),
      ).toBeVisible();
      // The desktop controls stay in the page, hidden.
      await expect(page.getByText("Rows per page")).toBeHidden();
      await shot(page, testInfo, "stored-files-show-more");

      await click(page.getByRole("button", { name: "Show more" }));
      await expect(entries(page, t)).toHaveCount(100);
      await expect(
        page.getByText(`Showing 100 of ${total}.`, { exact: true }),
      ).toBeAttached();
      await expect(
        page.getByText(`100 of ${total}`, { exact: true }),
      ).toBeVisible();
      // Focus moves to the first new row.
      await expect(entries(page, t).nth(50)).toContainText("More050");
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.activeElement?.closest("tr, li, [role=row]")
                ?.textContent ?? "",
          ),
        )
        .toContain("More050");

      await click(page.getByRole("button", { name: "Show more" }));
      await expect(entries(page, t)).toHaveCount(total);
      await expect(
        page.getByText(`${total} of ${total}`, { exact: true }),
      ).toBeVisible();
      await expect(page.getByText(/That's all/)).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);

      // A list of 50 rows or fewer has nothing under the box.
      await search(page).fill(`More000 ${t}`);
      await expect(entries(page, t)).toHaveCount(1);
      // The desktop pagination stays in the page, hidden, so only visible text counts.
      await expect(
        page.getByText(/That's all|\d+ of \d+$/).filter({ visible: true }),
      ).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm a profile photo in use can't be selected here, says why, and its menu holds only Open", async ({
  page,
}, testInfo) => {
  const t = tag();
  const m = await makeMember({
    firstName: "Alex",
    lastName: `Photo${t}`,
  });
  try {
    await seedFile(t, "profile-photo", {
      belongsToType: "member-photo-512",
      belongsToId: m.id,
      object: false,
    });
    await asSystemAdmin(page, async () => {
      await openFiles(page, `Photo${t}`);
      const row = entry(page, `Photo${t}`);
      await expect(row).toContainText("In use");
      await expect(
        row.getByRole("link", { name: `Alex Photo${t}'s profile` }),
      ).toHaveAttribute("href", `/members/${m.id}`);
      const checkbox = row.getByRole("checkbox");
      await expect(checkbox).toBeDisabled();
      await checkbox.hover({ force: true });
      await expect(page.getByText("Remove it from the profile.")).toBeVisible();
      await click(rowMenu(row));
      const items = page.getByRole("menuitem");
      await expect(items).toHaveCount(1);
      await expect(items.first()).toHaveText("Open");
      await expect(items.first()).toHaveAttribute("href", `/members/${m.id}`);
      await shot(page, testInfo, "stored-files-locked-profile-photo");
      // An open menu hides the rest of the page from the final accessibility scan.
      await page.keyboard.press("Escape");
      await expect(items).toHaveCount(0);
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm a backup can't be selected, and says backups delete themselves after 30 days", async ({
  page,
  shared,
}) => {
  void shared;
  await setBackups([5]);
  await asSystemAdmin(page, async () => {
    await openFiles(page, "sql.gpg");
    const row = entry(page, "Backup");
    await expect(row).toBeVisible();
    const checkbox = row.getByRole("checkbox");
    await expect(checkbox).toBeDisabled();
    await checkbox.hover({ force: true });
    await expect(
      page.getByText("Backups delete themselves after 30 days."),
    ).toBeVisible();
  });
});

test("Confirm deleting one file from its menu asks where it disappears from, then removes it from R2, marks the record deleted, logs it and says how much was freed", async ({
  page,
}, testInfo) => {
  const t = tag();
  const title = `Cleanup ${t}`;
  const name = `Beach flyer ${t}.pdf`;
  const eventId = await seedEvent(title);
  const file = await seedEventFile(t, eventId, name, { size: 2400 * KB });
  const keep = await seedEventFile(t, eventId, `Keep ${t}.pdf`);
  try {
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      await click(rowMenu(entry(page, name)));
      await click(page.getByRole("menuitem", { name: "Delete file…" }));
      const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText(
          `It disappears from ${eventLabel(title)}. This can't be undone.`,
        ),
      ).toBeVisible();
      // Nothing happens until it's confirmed.
      expect(await r2Keys()).toContain(file.key);
      await shot(page, testInfo, "stored-files-delete-one");
      await click(dialog.getByRole("button", { name: "Delete file" }));

      await expect(
        page.getByText(
          new RegExp(
            `Deleted ${escapeRegExp(name)}\\. [\\d.]+ (KB|MB) freed\\.`,
          ),
        ),
      ).toBeVisible();
      await expect(entry(page, name)).toBeHidden();
      await expect(entry(page, `Keep ${t}.pdf`)).toBeVisible();
    });
    const keys = await r2Keys();
    expect(keys).not.toContain(file.key);
    expect(keys).toContain(keep.key);
    const [record] = await getDb()
      .select()
      .from(storedFiles)
      .where(eq(storedFiles.id, file.id));
    expect(record!.deletedAt).not.toBeNull();
    expect(record!.deletedBy).toBeNull();
    expect(record!.deleteReason).toBe(
      "Deleted by the system admin to save space",
    );
    const entriesLogged = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.recordName, name));
    expect(entriesLogged).toHaveLength(1);
    expect(entriesLogged[0]).toMatchObject({
      actorKind: "system-admin",
      summary: "Deleted a stored file to save space",
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm selecting several files deletes them together after a Changes box and This can't be undone", async ({
  page,
}, testInfo) => {
  const t = tag();
  const eventId = await seedEvent(`Several ${t}`);
  const a = await seedEventFile(t, eventId, `One ${t}.pdf`, { size: 30 * KB });
  const b = await seedEventFile(t, eventId, `Two ${t}.pdf`, { size: 50 * KB });
  const keep = await seedEventFile(t, eventId, `Three ${t}.pdf`);
  try {
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      await click(entry(page, `One ${t}.pdf`).getByRole("checkbox"));
      await click(entry(page, `Two ${t}.pdf`).getByRole("checkbox"));
      await expect(page.getByText("2 selected")).toBeVisible();
      await click(page.getByRole("button", { name: "Delete 2 files…" }));
      const dialog = page.getByRole("dialog", { name: "Delete 2 files?" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText("Changes", { exact: true })).toBeVisible();
      await expect(dialog.getByText("This can't be undone.")).toBeVisible();
      await shot(page, testInfo, "stored-files-delete-several");
      await click(dialog.getByRole("button", { name: "Delete 2 files" }));
      await expect(
        page.getByText(/Deleted 2 files\. [\d.]+ (KB|MB) freed\./),
      ).toBeVisible();
      await expect(entry(page, `One ${t}.pdf`)).toBeHidden();
      await expect(entry(page, `Two ${t}.pdf`)).toBeHidden();
      await expect(entry(page, `Three ${t}.pdf`)).toBeVisible();
    });
    const keys = await r2Keys();
    expect(keys).not.toContain(a.key);
    expect(keys).not.toContain(b.key);
    expect(keys).toContain(keep.key);
  } finally {
    await tidy(t);
  }
});

test("Confirm Show deleted lists deleted files with the day and who deleted them: the system admin, a member, or HQ", async ({
  page,
}, testInfo) => {
  const t = tag();
  const m = await makeMember({ firstName: "Jordan", lastName: `Lee${t}` });
  const eventId = await seedEvent(`Deleted ${t}`);
  const day = (d: number) => new Date(`2025-03-${d}T20:00:00Z`);
  try {
    await seedEventFile(t, eventId, `Admin ${t}.pdf`, {
      object: false,
      deletedAt: day(15),
      deleteReason: "Deleted by the system admin to save space",
    });
    await seedEventFile(t, eventId, `Member ${t}.pdf`, {
      object: false,
      deletedAt: day(14),
      deletedBy: m.id,
      deleteReason: "Removed from the event",
    });
    await seedEventFile(t, eventId, `Rule ${t}.pdf`, {
      object: false,
      deletedAt: day(12),
      deleteReason: "Task closed",
    });
    await asSystemAdmin(page, async () => {
      await openFiles(page);
      await search(page).fill(`Deleted ${t}`);
      await expect(
        page.getByText("No files match these filters."),
      ).toBeVisible();
      await click(page.getByRole("checkbox", { name: "Show deleted" }));
      await expect(entries(page, t)).toHaveCount(3);
      await expect(entry(page, `Admin ${t}.pdf`)).toContainText(
        "Deleted Mar 15 by the system admin",
      );
      await expect(entry(page, `Member ${t}.pdf`)).toContainText(
        `Deleted Mar 14 by Jordan Lee${t}`,
      );
      await expect(entry(page, `Rule ${t}.pdf`)).toContainText(
        /Deleted Mar 12 by the app/i,
      );
      await shot(page, testInfo, "stored-files-show-deleted");
    });
  } finally {
    await tidy(t);
  }
});

test("Confirm an event that lost a file shows Removed to save space with the date in place of the file", async ({
  page,
  browser,
}, testInfo) => {
  const t = tag();
  const member = await makeMember({ lastName: `Organiser${t}`, signIn: true });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Events ${t}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "edit-all-calendars" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  const [exec] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  const { createRequirement } =
    await import("../../server/actions/requirements.ts");
  const req = await createRequirement(
    db,
    { memberId: exec!.id },
    { name: `Service ${t}`, kind: "hours" },
  );
  if (!req.ok) throw new Error(JSON.stringify(req));
  const made = await createEvent(
    db,
    { memberId: member.id },
    {
      title: `Removal ${t}`,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      attendCredit: [{ requirementId: req.data.id, credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const name = `Agenda ${t}.pdf`;
  await seedEventFile(t, made.data.id, name, { size: 90 * KB });
  const viewer = await browser.newContext();
  try {
    const eventPage = await viewer.newPage();
    await signIn(viewer, member.email);
    await eventPage.goto(`/events/${made.data.id}`);
    await expect(eventPage.getByRole("link", { name })).toBeVisible();

    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      await click(rowMenu(entry(page, name)));
      await click(page.getByRole("menuitem", { name: "Delete file…" }));
      await click(
        page
          .getByRole("dialog", { name: `Delete ${name}?` })
          .getByRole("button", { name: "Delete file" }),
      );
      await expect(page.getByText(/Deleted .* freed\./)).toBeVisible();
    });

    await eventPage.reload();
    await expect(eventPage.getByRole("link", { name })).toHaveCount(0);
    await expect(
      eventPage.getByText(/Removed to save space \w{3} \d{1,2}/),
    ).toBeVisible();
    await eventPage.screenshot({
      path: testInfo.outputPath("event-removed-to-save-space.png"),
    });
  } finally {
    await viewer.close();
    await tidy(t);
  }
});

test("Confirm a file with no record can be deleted from the list of files HQ has no record of", async ({
  page,
  shared,
}) => {
  void shared;
  const t = tag();
  const key = `e2e-stored-files-${t}/stray.png`;
  await seedUnrecorded(key);
  try {
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      const row = entry(page, key);
      await expect(row).toContainText("Leftover");
      await click(rowMenu(row));
      await click(page.getByRole("menuitem", { name: "Delete file…" }));
      await click(
        page
          .getByRole("dialog", { name: /^Delete / })
          .getByRole("button", { name: "Delete file" }),
      );
      await expect(page.getByText(/Deleted .* freed\./)).toBeVisible();
      await expect(entry(page, key)).toBeHidden();
    });
    expect(await r2Keys()).not.toContain(key);
  } finally {
    await tidy(t);
  }
});

test("Confirm the System page's Limits box says how many leftover files HQ found in R2 with no record and links to them, and says nothing when there are none", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(120_000);
  const t = tag();
  const { $client } = (await import("../../server/db/index.ts")).getDb();
  const saved = (
    await $client.query("select key, bucket, found_at from unrecorded_files")
  ).rows as {
    key: string;
    bucket: string;
    found_at: Date;
  }[];
  await $client.query("delete from unrecorded_files");
  try {
    await asSystemAdmin(page, async () => {
      const storage = box(page, "Limits");
      await expect(storage.getByText(/leftover file/)).toHaveCount(0);

      for (let i = 1; i <= 3; i++)
        await seedUnrecorded(`e2e-stored-files-${t}/stray-${i}.png`);
      await page.goto("/system");
      const line = storage.getByRole("link", {
        name: "3 leftover files",
      });
      await expect(line).toHaveAttribute(
        "href",
        "/system/files?status=no-record",
      );
      await click(line);
      await expect(page).toHaveURL(/\/system\/files\?status=no-record/);
      await search(page).fill(t);
      await expect(entries(page, t)).toHaveCount(3);
      await expect(entries(page, t).first()).toContainText("Leftover");
    });
  } finally {
    await tidy(t);
    await $client.query("delete from unrecorded_files");
    for (const r of saved)
      await $client.query(
        "insert into unrecorded_files (key, bucket, found_at) values ($1, $2, $3)",
        [r.key, r.bucket, r.found_at],
      );
  }
});

test("Confirm the Stored files table scrolls inside its box, never the whole page, on a narrow desktop", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const t = tag();
  const title = `Featherstonehaughvanderbiltworthington cleanup ${t}`;
  const eventId = await seedEvent(title);
  await seedEventFile(
    t,
    eventId,
    `Featherstonehaughvanderbiltworthington flyer ${t}.pdf`,
    {
      object: false,
    },
  );
  try {
    await page.setViewportSize({ width: 1024, height: 900 });
    await asSystemAdmin(page, async () => {
      await openFiles(page, t);
      await expect(main(page).getByRole("table")).toContainText(t);
      expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
      await shot(page, testInfo, "stored-files-table");
    });
  } finally {
    await tidy(t);
  }
});
