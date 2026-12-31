import type { Page, Request, TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db";
import { chapterSettings } from "../../server/db/schema";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { makeMember } from "./google-sign-in-helpers";
import { click, isPhone, needsDatabase, SEEDED } from "./shell-helpers";
import { asSystemAdmin, atPhoneWidth } from "./system-page-helpers";
import { holdUploadSettings } from "./upload-settings-helpers";

// The system admin's Alerts and Uploads settings. What the server does with
// them is in system-settings.test.ts (Vitest).
//
// Uploads and the other pages that read these settings are in other specs, so
// this file runs apart from all of them.
//
// Assumptions the build must meet:
// - Pages: /system/settings/alerts (one link per meter, showing "On" or
//   "Off"), a page per meter behind those links, and /system/settings/uploads.
// - An alert's page: checkbox "Send this alert" (the other fields disabled
//   while it's off), "First alert at", "Second alert at", "Also when the month
//   is on pace to run out" (database hours), checkboxes "Me (the system admin)"
//   and one naming the advisor, a picker with the placeholder "Add people",
//   and a "Remove ..." button per chosen person. "First alert at" has an info
//   button "About alert levels".
// - Uploads: "Quality" and "Longest side" for photos, then the same two labels
//   for graphics, "Images", "Documents", and "Put back the defaults".
// - Both save with "Save changes", through a Server Action.
// - A fifth meter, "Messages", shows while the messages switch is on for
//   anyone. While it's off there are four meters and no "Messages" row.
// - Alerts tests leave every alert as it started: database hours (and Messages,
//   where it's there) on, the other three off.
// - The e2e database has no advisor address.
// - The advisor's address: below the alerts list, a box headed "The advisor"
//   with one field "Advisor email" (Optional), "No advisor email is set." while
//   there is none, and "Save changes"; a save shows "Saved.".

const ALERTS = "/system/settings/alerts";
const UPLOADS = "/system/settings/uploads";

needsDatabase();
// A missing control fails the test instead of using up its whole time.
test.use({ actionTimeout: 10_000 });
// Waiting for the one system admin login counts against a test's time.
test.beforeEach(() => test.setTimeout(120_000));

const box = (page: Page, name: string | RegExp) =>
  page.getByRole("checkbox", { name });
const field = (page: Page, name: string | RegExp) =>
  page
    .getByRole("spinbutton", { name })
    .or(page.getByRole("textbox", { name }));
const quality = (page: Page) => field(page, /^Quality/);
const longestSide = (page: Page) => field(page, /^Longest side/);
const images = (page: Page) => field(page, /^Images/);
const documents = (page: Page) => field(page, /^Documents/);
// The settings menu has a "Messages" link too, ahead of the page's own.
const row = (page: Page, meter: string) =>
  page
    .getByRole("main")
    .getByRole("link", { name: new RegExp(`^${meter}`) })
    .last();

/** Screenshot and axe for a page reached by a click as much as by its address. */
async function proven(page: Page, testInfo: TestInfo, name: string) {
  await checkAccessibility(page);
  await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    fullPage: true,
  });
}

async function openAlert(page: Page, meter: string) {
  await page.goto(ALERTS);
  await click(row(page, meter));
  await expect(box(page, "Send this alert")).toBeVisible();
}

/** Presses Save changes and waits for HQ's answer. Returns the request sent. */
async function save(page: Page): Promise<Request> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        !!r.request().headers()["next-action"],
    ),
    click(page.getByRole("button", { name: "Save changes" })),
  ]);
  await response.finished();
  return response.request();
}

async function turnAlertOff(page: Page, meter: string) {
  await openAlert(page, meter);
  await box(page, "Send this alert").uncheck();
  await save(page);
}

async function removeChosen(page: Page) {
  const chosen = page
    .getByRole("main")
    .getByRole("button", { name: /^Remove / });
  while (await chosen.count()) await click(chosen.first());
}

/** Chooses one person in "Add people". */
async function pick(page: Page, lastName: string) {
  // On a phone, tapping the field opens a sheet to search and pick in.
  const add = page.getByPlaceholder("Add people");
  const sheet = page.getByRole("dialog", { name: "Add people" });
  if (isPhone(page)) {
    await click(add);
    await sheet.getByPlaceholder("Add people").fill(lastName);
  } else {
    await add.fill(lastName);
  }
  await click(page.getByRole("option", { name: new RegExp(lastName) }).first());
  if (isPhone(page)) {
    await click(sheet.getByRole("button", { name: "Done" }));
    await expect(sheet).toBeHidden();
  } else {
    await page.keyboard.press("Escape");
  }
}

async function turnAlertOn(page: Page, meter: string) {
  await openAlert(page, meter);
  await box(page, "Send this alert").check();
  await box(page, /^Me \(the system admin\)/).check();
  await save(page);
}

// Settings lists its groups with their summary lines on a phone only.
async function expectSummary(page: Page, summary: string) {
  await atPhoneWidth(page, async () => {
    await page.goto("/system/settings");
    await expect(
      page.getByRole("main").getByText(summary).first(),
    ).toBeVisible();
  });
}

/** Sends a captured save again with whatever cookies `as` has. */
async function replay(as: Page, sent: Request, path?: string) {
  const headers = Object.fromEntries(
    Object.entries(await sent.allHeaders()).filter(
      ([name]) =>
        !name.startsWith(":") &&
        !["cookie", "content-length", "host"].includes(name),
    ),
  );
  await as.context().request.post(path ?? sent.url(), {
    headers,
    data: sent.postDataBuffer()!,
    maxRedirects: 0,
    failOnStatusCode: false,
  });
}

test("Confirm the alert settings open with database hours on at 50% and 80% to the system admin and the advisor, Messages on where it's switched on, and emails, jobs and storage off", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await expectSummary(
      page,
      switchOn("messages") ? "2 on; 3 off" : "Database hours on; 3 off",
    );

    await page.goto(ALERTS);
    const onToStart = switchOn("messages")
      ? ["Database hours", "Messages"]
      : ["Database hours"];
    for (const meter of onToStart) {
      await expect(row(page, meter)).toContainText(/On(?![a-z])|At \d/);
    }
    for (const meter of [
      "Emails sent today",
      "Jobs run today",
      "Files stored",
    ]) {
      await expect(row(page, meter)).toContainText("Off");
    }
    if (!switchOn("messages")) {
      await expect(row(page, "Messages")).toHaveCount(0);
    }
    await proven(page, testInfo, "alerts");

    await openAlert(page, "Database hours");
    await expect(box(page, "Send this alert")).toBeChecked();
    await expect(field(page, /^First alert at/)).toHaveValue("50");
    await expect(field(page, /^Second alert at/)).toHaveValue("80");
    await expect(box(page, /on pace to run out/)).toBeChecked();
    await expect(box(page, /^Me \(the system admin\)/)).toBeChecked();
    await expect(box(page, /advisor/i)).toBeChecked();
    await proven(page, testInfo, "alert-database-hours");

    await openAlert(page, "Jobs run today");
    await expect(box(page, "Send this alert")).not.toBeChecked();
    await expect(field(page, /^First alert at/)).toBeDisabled();
  });
});

test("Confirm Alerts is titled once, by the group's name, and its list keeps the name Alerts", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto(ALERTS);
    const main = page.getByRole("main");
    const list = main.getByRole("region", { name: "Alerts", exact: true });
    await expect(
      list.getByRole("link", { name: /^Database hours/ }),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", { name: "Alerts", exact: true }),
    ).toHaveCount(1);
    await expect(list.getByRole("heading")).toHaveCount(0);
    await expect(list).not.toHaveText(/^\s*Alerts/, { useInnerText: true });
    await proven(page, testInfo, "alerts-titled-once");
  });
});

test("Confirm the system admin turns on the jobs alert at 80% and chooses who gets it", async ({
  page,
}, testInfo) => {
  const member = await makeMember({ password: false });
  const lastName = member.email.match(/^gsi-(.+)@/)![1];
  await asSystemAdmin(page, async () => {
    let saved = false;
    try {
      await openAlert(page, "Jobs run today");
      await box(page, "Send this alert").check();
      await field(page, /^First alert at/).fill("80");
      await box(page, /^Me \(the system admin\)/).uncheck();
      await box(page, /advisor/i).uncheck();
      // Turning an alert off keeps who got it, so an earlier run's choice can
      // still be listed.
      await removeChosen(page);
      // From here a save can go through, so the alert is turned off afterwards.
      saved = true;
      await click(page.getByRole("button", { name: "Save changes" }));
      await expect(page.getByText("Choose at least one person.")).toBeVisible();
      await expect(field(page, /^First alert at/)).toHaveValue("80");

      await pick(page, lastName);
      await save(page);

      await openAlert(page, "Jobs run today");
      await expect(box(page, "Send this alert")).toBeChecked();
      await expect(field(page, /^First alert at/)).toHaveValue("80");
      await expect(page.getByRole("main")).toContainText(lastName);
      await proven(page, testInfo, "alert-jobs-saved");
      await page.goto(ALERTS);
      await expect(row(page, "Jobs run today")).toContainText("At 80%");
    } finally {
      if (saved) await turnAlertOff(page, "Jobs run today");
    }
  });
});

test("Confirm the upload settings open at the defaults", async ({
  page,
}, testInfo) => {
  const release = await holdUploadSettings();
  try {
    await asSystemAdmin(page, async () => {
      await expectSummary(page, "Photos 80, graphics 92");

      await page.goto(UPLOADS);
      await expect(quality(page).nth(0)).toHaveValue("80");
      await expect(longestSide(page).nth(0)).toHaveValue(/^1,?600$/);
      await expect(quality(page).nth(1)).toHaveValue("92");
      await expect(longestSide(page).nth(1)).toHaveValue(/^2,?048$/);
      await expect(images(page)).toHaveValue("2");
      await expect(documents(page)).toHaveValue("10");
      await expect(page.getByRole("main")).toContainText(
        "Files already stored don't change.",
      );
      await proven(page, testInfo, "uploads");
    });
  } finally {
    await release();
  }
});

test("Confirm saving a quality below 50, an image cap above 5 MB or a longest side out of range is refused with the reason", async ({
  page,
}, testInfo) => {
  const release = await holdUploadSettings();
  try {
    await asSystemAdmin(page, async () => {
      await page.goto(UPLOADS);
      await quality(page).nth(0).fill("49");
      await images(page).fill("6");
      await longestSide(page).nth(1).fill("639");
      await click(page.getByRole("button", { name: "Save changes" }));
      for (const message of [
        "Enter a quality from 50 to 100.",
        "Enter a cap of 5 MB or less.",
        "Enter a longest side from 640 to 4,096 pixels.",
      ]) {
        await expect(page.getByRole("main")).toContainText(message);
      }
      // What was typed stays; nothing was saved.
      await expect(quality(page).nth(0)).toHaveValue("49");
      await proven(page, testInfo, "uploads-refused");
      await page.goto(UPLOADS);
      await expect(quality(page).nth(0)).toHaveValue("80");
      await expect(images(page)).toHaveValue("2");
      await expect(longestSide(page).nth(1)).toHaveValue(/^2,?048$/);
    });
  } finally {
    await release();
  }
});

test("Confirm a new photo quality is used for the next photo prepared for upload", async ({
  page,
}, testInfo) => {
  const release = await holdUploadSettings();
  try {
    await asSystemAdmin(page, async () => {
      let saved = false;
      try {
        await page.goto(UPLOADS);
        await quality(page).nth(0).fill("60");
        await save(page);
        saved = true;

        await page.goto("/test/uploads");
        await expect(page.getByText(/Photo level:/)).toContainText(
          "quality 60",
        );
        await page.evaluate(() => {
          const original = HTMLCanvasElement.prototype.toBlob;
          HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
            document.body.dataset.quality = String(q);
            return original.call(this, cb, type, q);
          };
        });
        const png = await page.evaluate(() => {
          const canvas = document.createElement("canvas");
          canvas.width = 800;
          canvas.height = 600;
          canvas.getContext("2d")!.fillRect(0, 0, 400, 300);
          return canvas.toDataURL("image/png").split(",")[1];
        });
        await page.getByLabel("Level").selectOption("Photo");
        await page.getByLabel("Choose a file").setInputFiles({
          name: "photo.png",
          mimeType: "image/png",
          buffer: Buffer.from(png, "base64"),
        });
        await click(page.getByRole("button", { name: "Prepare" }));
        await expect(page.getByRole("status")).toContainText("Type:");
        await expect(page.locator("body")).toHaveAttribute(
          "data-quality",
          "0.6",
        );
        await proven(page, testInfo, "new-photo-quality");
      } finally {
        if (saved) {
          await page.goto(UPLOADS);
          await click(page.getByText("Put back the defaults"));
          await expect(quality(page).nth(0)).toHaveValue("80");
          await save(page);
        }
      }
    });
  } finally {
    await release();
  }
});

test("Confirm an admin who isn't the system admin can't open or change the alert and upload settings", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const release = await holdUploadSettings();
  const context = await browser.newContext({ baseURL });
  try {
    const admin = await context.newPage();
    await signIn(context, SEEDED.admin);
    await asSystemAdmin(page, async () => {
      // A real save of each, then put back, so it can be sent again.
      await page.goto(UPLOADS);
      await quality(page).nth(1).fill("70");
      const uploadSave = await save(page);
      await page.goto(UPLOADS);
      await quality(page).nth(1).fill("92");
      await save(page);

      await openAlert(page, "Jobs run today");
      await box(page, "Send this alert").check();
      await field(page, /^First alert at/).fill("80");
      await box(page, /^Me \(the system admin\)/).check();
      const alertSave = await save(page);
      await turnAlertOff(page, "Jobs run today");

      try {
        for (const path of [ALERTS, UPLOADS]) {
          const response = await admin.goto(path);
          expect(response!.status(), path).toBe(404);
        }
        await admin.screenshot({
          path: testInfo.outputPath("admin-refused.png"),
        });
        // The same saves with the admin's session, at the settings' own
        // address and at one an admin may open.
        for (const path of [undefined, "/settings/account"]) {
          await replay(admin, uploadSave, path);
          await replay(admin, alertSave, path);
        }
        await page.goto(UPLOADS);
        await expect(quality(page).nth(1)).toHaveValue("92");
        await openAlert(page, "Jobs run today");
        await expect(box(page, "Send this alert")).not.toBeChecked();

        // The saves themselves work when the system admin sends them again.
        await replay(page, uploadSave);
        await replay(page, alertSave);
        await page.goto(UPLOADS);
        await expect(quality(page).nth(1)).toHaveValue("70");
        await openAlert(page, "Jobs run today");
        await expect(box(page, "Send this alert")).toBeChecked();
      } finally {
        await turnAlertOff(page, "Jobs run today");
        await page.goto(UPLOADS);
        await quality(page).nth(1).fill("92");
        await save(page);
      }
    });
  } finally {
    await context.close();
    await release();
  }
});

const advisorBox = (page: Page) =>
  page.getByRole("region", { name: "The advisor" });
const advisorEmail = (page: Page) =>
  advisorBox(page).getByRole("textbox", { name: /^Advisor email/ });

/** Runs `body` with no advisor email stored, then puts back what was there. */
async function withoutAdvisor(body: () => Promise<void>) {
  const db = getDb();
  const isAdvisor = eq(chapterSettings.name, "advisorEmail");
  const before = await db.select().from(chapterSettings).where(isAdvisor);
  await db.delete(chapterSettings).where(isAdvisor);
  try {
    await body();
  } finally {
    await db.delete(chapterSettings).where(isAdvisor);
    if (before.length) await db.insert(chapterSettings).values(before);
  }
}

test("Confirm the system admin sees that no advisor email is set, saves one, and clearing it says so again", async ({
  page,
}, testInfo) => {
  const address = "advisor-e2e@example.com";
  await asSystemAdmin(page, () =>
    withoutAdvisor(async () => {
      await page.goto(ALERTS);
      await expect(advisorEmail(page)).toHaveValue("");
      await expect(advisorBox(page)).toContainText("Optional");
      await expect(advisorBox(page)).toContainText(
        "For the chapter's advisor, who doesn't need an account here.",
      );
      await proven(page, testInfo, "advisor-none");

      await advisorEmail(page).fill(address);
      await save(page);
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await page.goto(ALERTS);
      await expect(advisorEmail(page)).toHaveValue(address);
      await proven(page, testInfo, "advisor-saved");
      await openAlert(page, "Database hours");
      await expect(page.getByRole("main")).toContainText(address);

      await page.goto(ALERTS);
      await advisorEmail(page).fill("");
      await save(page);
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await page.goto(ALERTS);
      await expect(advisorEmail(page)).toHaveValue("");
      await expect(advisorBox(page)).toContainText(
        "For the chapter's advisor, who doesn't need an account here.",
      );
      await openAlert(page, "Database hours");
      await expect(box(page, /advisor/i)).toBeVisible();
      await expect(page.getByRole("main")).toContainText(
        /No advisor email is set/,
      );
      await proven(page, testInfo, "advisor-cleared");
    }),
  );
});

test("Confirm an advisor email that isn't an email address is refused with the reason and not saved", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, () =>
    withoutAdvisor(async () => {
      await page.goto(ALERTS);
      await advisorEmail(page).fill("not-an-email");
      await click(
        advisorBox(page).getByRole("button", { name: "Save changes" }),
      );
      await expect(advisorBox(page)).toContainText(
        "Enter an email address, like name@example.com.",
      );
      await expect(advisorEmail(page)).toHaveValue("not-an-email");
      await proven(page, testInfo, "advisor-refused");
      await page.goto(ALERTS);
      await expect(advisorEmail(page)).toHaveValue("");
    }),
  );
});

test("Confirm an admin who isn't the system admin can't change the advisor email", async ({
  page,
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL });
  try {
    const admin = await context.newPage();
    await signIn(context, SEEDED.admin);
    await asSystemAdmin(page, () =>
      withoutAdvisor(async () => {
        // A real save, then cleared, so it can be sent again.
        await page.goto(ALERTS);
        await advisorEmail(page).fill("replayed@example.com");
        const sent = await save(page);
        await page.goto(ALERTS);
        await advisorEmail(page).fill("");
        await save(page);

        // With the admin's session, at the setting's own address and at one an
        // admin may open.
        await replay(admin, sent);
        await replay(admin, sent, "/settings/account");
        await page.goto(ALERTS);
        await expect(advisorEmail(page)).toHaveValue("");

        // The same save works when the system admin sends it again.
        await replay(page, sent);
        await page.goto(ALERTS);
        await expect(advisorEmail(page)).toHaveValue("replayed@example.com");
      }),
    );
  } finally {
    await context.close();
  }
});

test("Confirm with no advisor address the line under The advisor says nothing is sent to them, and the checkbox still keeps the choice", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await openAlert(page, "Database hours");
    await expect(page.getByRole("main")).toContainText(
      "No advisor email is set, so this sends nothing to the advisor.",
    );
    await proven(page, testInfo, "advisor-not-set");
    try {
      await box(page, /advisor/i).uncheck();
      await save(page);
      await openAlert(page, "Database hours");
      await expect(box(page, /advisor/i)).not.toBeChecked();
    } finally {
      await openAlert(page, "Database hours");
      await box(page, /advisor/i).check();
      await save(page);
    }
  });
});

test("Confirm the info button after First alert at explains alert levels on focus and on tap, even with the alert off, and Second alert at has none", async ({
  page,
}, testInfo) => {
  const about = page.getByRole("button", { name: "About alert levels" });
  const explanation = page
    .getByText(
      "The app checks once a day and emails the people chosen when a meter passes a level.",
    )
    .filter({ visible: true })
    .first();
  await asSystemAdmin(page, async () => {
    await openAlert(page, "Database hours");
    await expect(about).toHaveCount(1);
    // The only info button on the form, so the second level has none.
    await expect(
      page.getByRole("main").getByRole("button", { name: /^About / }),
    ).toHaveCount(1);
    await expect(explanation).toBeHidden();

    // It sits right before its field, so Shift+Tab from the field reaches it.
    await field(page, /^First alert at/).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(about).toBeFocused();
    await expect(explanation).toBeVisible();
    await proven(page, testInfo, "alert-levels-info-focus");

    await openAlert(page, "Jobs run today");
    await expect(box(page, "Send this alert")).not.toBeChecked();
    await click(about);
    await expect(explanation).toBeVisible();
    await proven(page, testInfo, "alert-levels-info-tap");
  });
});

test("Confirm the Alerts summary on Settings counts the alerts that are on, up to all of them and then none", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    try {
      await turnAlertOn(page, "Jobs run today");
      await expectSummary(
        page,
        switchOn("messages") ? "3 on; 2 off" : "2 on; 2 off",
      );
      await proven(page, testInfo, "alerts-summary-two");
      await turnAlertOn(page, "Emails sent today");
      await expectSummary(
        page,
        switchOn("messages") ? "4 on; 1 off" : "3 on; 1 off",
      );
      await turnAlertOn(page, "Files stored");
      await expectSummary(page, switchOn("messages") ? "All 5 on" : "All 4 on");
      await proven(page, testInfo, "alerts-summary-all");
      for (const meter of [
        "Database hours",
        "Emails sent today",
        "Jobs run today",
        "Files stored",
        ...(switchOn("messages") ? ["Messages"] : []),
      ]) {
        await turnAlertOff(page, meter);
      }
      await expectSummary(page, "All off");
    } finally {
      for (const meter of [
        "Emails sent today",
        "Jobs run today",
        "Files stored",
      ]) {
        await turnAlertOff(page, meter);
      }
      await turnAlertOn(page, "Database hours");
      if (switchOn("messages")) await turnAlertOn(page, "Messages");
    }
  });
});

test("Confirm an alert sent to the system admin, the advisor and three members reads System admin, Advisor and 3 more on its row", async ({
  page,
}, testInfo) => {
  const lastNames: string[] = [];
  for (let i = 0; i < 3; i++) {
    const member = await makeMember({ password: false });
    lastNames.push(member.email.match(/^gsi-(.+)@/)![1]);
  }
  await asSystemAdmin(page, async () => {
    try {
      await openAlert(page, "Files stored");
      await box(page, "Send this alert").check();
      await field(page, /^First alert at/).fill("50");
      await field(page, /^Second alert at/).fill("80");
      await box(page, /^Me \(the system admin\)/).check();
      await box(page, /advisor/i).check();
      await removeChosen(page);
      for (const lastName of lastNames) await pick(page, lastName);
      await save(page);

      await page.goto(ALERTS);
      await expect(row(page, "Files stored")).toContainText(
        "At 50% and 80% · System admin, Advisor and 3 more",
      );
      await proven(page, testInfo, "alert-row-and-more");
    } finally {
      // Back to how an unused alert starts, so no later test finds these.
      await openAlert(page, "Files stored");
      await box(page, "Send this alert").check();
      await field(page, /^First alert at/).fill("80");
      await field(page, /^Second alert at/).fill("");
      await box(page, /advisor/i).uncheck();
      await removeChosen(page);
      await save(page);
      await turnAlertOff(page, "Files stored");
    }
  });
});

test("Confirm the Documents hint reads 10 MB to start, at most 100", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto(UPLOADS);
    await expect(page.getByRole("main")).toContainText(
      "10 MB to start, at most 100.",
    );
    await proven(page, testInfo, "documents-hint");
  });
});
