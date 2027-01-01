import type { Page, Request, TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import pg from "pg";
import { getDb } from "../../server/db";
import {
  chapterSettings,
  featureSwitchAudience,
  featureSwitches,
} from "../../server/db/schema";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { makeMember } from "./google-sign-in-helpers";
import { uploadsSection } from "./shared-files-upload-helpers";
import { click, isPhone, needsDatabase, SEEDED } from "./shell-helpers";
import { asSystemAdmin, atPhoneWidth } from "./system-page-helpers";
import { holdUploadSettings } from "./upload-settings-helpers";

// The system admin's Alerts and Uploads settings. What the server does with
// them is in system-settings.test.ts (Vitest).
//
// Uploads and the other pages that read these settings are in other specs, so
// this file runs apart from all of them.
//
// Assumptions the build must meet (Settings > Alerts and Uploads):
// - Pages: /system/settings/alerts (one page, no per-meter pages) and
//   /system/settings/uploads.
// - Alerts: a lead, "Recipients" with a picker whose placeholder is "Add an
//   admin or member" and a "Remove ..." button per chosen person, "Advisor
//   email" (Optional), and a read-only box labelled "Alerts" headed "Always
//   on". "Save changes" and "Cancel" save and discard; a save shows "Saved.".
// - Uploads: "Maximum size" for documents, the "Shared file uploads" section.
// - A Messages row in the box shows while the messages switch is on for anyone.
// - The e2e database has no advisor address and nobody chosen to start.
// - Tests leave the settings as they started.

const ALERTS = "/system/settings/alerts";
const UPLOADS = "/system/settings/uploads";

needsDatabase();
// A missing control fails the test instead of using up its whole time.
test.use({ actionTimeout: 10_000 });
// Waiting for the one system admin login counts against a test's time.
test.beforeEach(() => test.setTimeout(120_000));

const advisorEmail = (page: Page) =>
  page.getByRole("textbox", { name: /^Advisor email/ });
const maximumSize = (page: Page) =>
  page
    .getByRole("spinbutton", { name: /^Maximum size/ })
    .or(page.getByRole("textbox", { name: /^Maximum size/ }));
const alwaysOn = (page: Page) =>
  page.getByRole("main").getByLabel("Alerts", { exact: true });

/** Screenshot and axe for a page reached by a click as much as by its address. */
async function proven(page: Page, testInfo: TestInfo, name: string) {
  await checkAccessibility(page);
  await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    fullPage: true,
  });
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

async function removeChosen(page: Page) {
  const chosen = page
    .getByRole("main")
    .getByRole("button", { name: /^Remove / });
  while (await chosen.count()) await click(chosen.first());
}

/** Chooses one person in "Add people". */
async function pick(page: Page, lastName: string) {
  // On a phone, tapping the field opens a sheet to search and pick in.
  const add = page.getByPlaceholder("Add an admin or member");
  const sheet = page.getByRole("dialog", { name: "Add an admin or member" });
  if (isPhone(page)) {
    await click(add);
    await sheet.getByPlaceholder("Add an admin or member").fill(lastName);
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

// Settings lists its groups with their summary lines on a phone only.
async function expectSummary(page: Page, summary: string) {
  await atPhoneWidth(page, async () => {
    await page.goto("/system/settings");
    await expect(
      page.getByRole("main").getByText(summary).first(),
    ).toBeVisible();
  });
}

async function expectSummaryOn(page: Page, summary: string) {
  await expectSummary(page, summary);
}

/**
 * Runs `body` with the shared files switch on for everyone, which is what
 * shows the Shared file uploads section, then puts the switch back. Takes the
 * lock the Feature switches specs hold, so none of them sees it changed.
 */
async function withSharedFilesOn(
  body: () => Promise<void>,
  state: "everyone" | "off" = "everyone",
) {
  const lock = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await lock.connect();
  await lock.query("select pg_advisory_lock($1)", [40_000_140]);
  const db = getDb();
  const name = "shared-files";
  const isIt = eq(featureSwitches.name, name);
  const before = await db.select().from(featureSwitches).where(isIt);
  const audience = await db
    .select()
    .from(featureSwitchAudience)
    .where(eq(featureSwitchAudience.switchName, name));
  try {
    await db.delete(featureSwitches).where(isIt);
    await db
      .insert(featureSwitches)
      .values({ name, state, changedAt: new Date() });
    await body();
  } finally {
    await db.delete(featureSwitches).where(isIt);
    if (before.length) await db.insert(featureSwitches).values(before);
    if (audience.length)
      await db
        .insert(featureSwitchAudience)
        .values(audience)
        .onConflictDoNothing();
    await lock.end();
  }
}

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

const LIMITS = [
  [
    "Database hours",
    "At 50%, at 80%, and when the month is on pace to run out",
  ],
  ["Data transfer", "At 50%, at 80%, and when the month is on pace to run out"],
  ["Emails sent today", "At 80%"],
  ["Jobs run today", "At 80%"],
  ["Files stored", "At 80%"],
  ["Backup", "When the last one is over 48 hours old"],
];

test("Confirm Alerts is one page with the lead, Recipients, Advisor email and a read-only Always on box listing each limit, with no per-meter pages, On or Off, levels or pace choices", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto(ALERTS);
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: "Alerts", exact: true }),
    ).toHaveCount(1);
    await expect(main).toContainText(
      "The app runs on free plans, and each has a limit. An email goes out before one is reached, so there's time to act. The numbers are checked once a day.",
    );
    await expect(main).toContainText("Recipients");
    await expect(main).toContainText(
      "Every system admin always gets them, so an alert never goes only to someone who has left.",
    );
    await expect(page.getByPlaceholder("Add an admin or member")).toBeVisible();
    await expect(advisorEmail(page)).toHaveValue("");
    await expect(main).toContainText("Optional");
    await expect(main).toContainText(
      "For the chapter's advisor, who doesn't need an account here.",
    );

    const box = alwaysOn(page);
    await expect(box).toContainText("Always on");
    for (const [name, when] of LIMITS) {
      await expect(box).toContainText(name);
      await expect(box).toContainText(when);
    }
    await expect(box).toContainText(
      "At the limit, the app stops for everyone until the 1st.",
    );
    await expect(box).toContainText(
      "At the limit, emails wait and go out later.",
    );
    await expect(box).toContainText(
      "Past the limit, reminders and other timed work can run late.",
    );
    await expect(box).toContainText(
      "Past the limit, storage starts to cost money.",
    );
    await expect(box).toContainText(
      "Without a recent backup, lost data can't be put back.",
    );
    if (switchOn("messages")) {
      await expect(box).toContainText("Messages");
      await expect(box).toContainText("At 60% and 80%");
    } else {
      await expect(box).not.toContainText("Messages");
    }
    // Read to, not changed.
    await expect(box.getByRole("checkbox")).toHaveCount(0);
    await expect(box.getByRole("textbox")).toHaveCount(0);
    await expect(box.getByRole("spinbutton")).toHaveCount(0);
    await expect(
      main.getByRole("link", { name: /^Database hours/ }),
    ).toHaveCount(0);
    for (const gone of ["On", "Off"]) {
      await expect(main.getByRole("checkbox", { name: gone })).toHaveCount(0);
    }
    await expect(main).not.toContainText("First alert at");
    await expect(main).not.toContainText("Second alert at");
    await expect(main).not.toContainText("Send this alert");
    await expect(main).not.toContainText("on pace to run out?");
    await expect(
      page.getByRole("button", { name: "Save changes" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    await proven(page, testInfo, "alerts-one-page");

    const old = await page.goto("/system/settings/alerts/database-hours");
    expect(old!.status()).toBe(404);
  });
});

test("Confirm choosing a recipient and an advisor email saves with the toast Saved., keeps both on reopening, and the Alerts row on a phone counts them", async ({
  page,
}, testInfo) => {
  const member = await makeMember({ password: false });
  const lastName = member.email.match(/^gsi-(.+)@/)![1];
  await asSystemAdmin(page, () =>
    withoutAdvisor(async () => {
      try {
        await page.goto(ALERTS);
        await expectSummaryOn(page, "System admins only");
        await page.goto(ALERTS);
        await pick(page, lastName);
        await advisorEmail(page).fill("advisor-e2e@example.com");
        await save(page);
        await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
        await proven(page, testInfo, "alerts-saved");

        await page.goto(ALERTS);
        await expect(page.getByRole("main")).toContainText(lastName);
        await expect(advisorEmail(page)).toHaveValue("advisor-e2e@example.com");
        await expectSummary(page, "System admins and 2 more");
      } finally {
        await page.goto(ALERTS);
        await removeChosen(page);
        await advisorEmail(page).fill("");
        await save(page);
      }
      await expectSummary(page, "System admins only");
    }),
  );
});

test("Confirm Cancel drops what was typed on Alerts", async ({ page }) => {
  await asSystemAdmin(page, () =>
    withoutAdvisor(async () => {
      await page.goto(ALERTS);
      await advisorEmail(page).fill("typed@example.com");
      await click(page.getByRole("button", { name: "Cancel" }));
      await page.goto(ALERTS);
      await expect(advisorEmail(page)).toHaveValue("");
    }),
  );
});

test("Confirm an advisor email that isn't an email address is refused with Enter an email address, like name@example.com., keeps what was typed and isn't saved", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, () =>
    withoutAdvisor(async () => {
      await page.goto(ALERTS);
      await advisorEmail(page).fill("not-an-email");
      await click(page.getByRole("button", { name: "Save changes" }));
      await expect(page.getByRole("main")).toContainText(
        "Enter an email address, like name@example.com.",
      );
      await expect(advisorEmail(page)).toHaveValue("not-an-email");
      await proven(page, testInfo, "advisor-refused");
      await page.goto(ALERTS);
      await expect(advisorEmail(page)).toHaveValue("");
    }),
  );
});

test("Confirm a save the app couldn't make shows Couldn't save. Try again. and keeps what was typed", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, () =>
    withoutAdvisor(async () => {
      await page.goto(ALERTS);
      await page.route("**/*", async (route) => {
        const r = route.request();
        if (r.method() === "POST" && r.headers()["next-action"]) {
          await route.fulfill({ status: 500, body: "Internal error" });
        } else await route.fallback();
      });
      await advisorEmail(page).fill("kept@example.com");
      await click(page.getByRole("button", { name: "Save changes" }));
      await expect(page.getByText("Couldn't save. Try again.")).toBeVisible();
      await expect(advisorEmail(page)).toHaveValue("kept@example.com");
      await proven(page, testInfo, "alerts-save-failed");
      await page.unroute("**/*");
      await page.goto(ALERTS);
      await expect(advisorEmail(page)).toHaveValue("");
    }),
  );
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
    await asSystemAdmin(page, () =>
      withoutAdvisor(async () => {
        // A real save of each, then put back, so it can be sent again.
        await page.goto(UPLOADS);
        await maximumSize(page).fill("11");
        const uploadSave = await save(page);
        await page.goto(UPLOADS);
        await maximumSize(page).fill("10");
        await save(page);

        await page.goto(ALERTS);
        await advisorEmail(page).fill("replayed@example.com");
        const alertSave = await save(page);
        await page.goto(ALERTS);
        await advisorEmail(page).fill("");
        await save(page);

        for (const path of [ALERTS, UPLOADS]) {
          const response = await admin.goto(path);
          expect(response!.status(), path).toBe(404);
        }
        await admin.screenshot({
          path: testInfo.outputPath("admin-refused.png"),
        });
        for (const path of [undefined, "/settings/account"]) {
          await replay(admin, uploadSave, path);
          await replay(admin, alertSave, path);
        }
        await page.goto(UPLOADS);
        await expect(maximumSize(page)).toHaveValue("10");
        await page.goto(ALERTS);
        await expect(advisorEmail(page)).toHaveValue("");

        // The saves themselves work when the system admin sends them again.
        await replay(page, uploadSave);
        await replay(page, alertSave);
        await page.goto(UPLOADS);
        await expect(maximumSize(page)).toHaveValue("11");
        await page.goto(ALERTS);
        await expect(advisorEmail(page)).toHaveValue("replayed@example.com");
        await advisorEmail(page).fill("");
        await save(page);
        await page.goto(UPLOADS);
        await maximumSize(page).fill("10");
        await save(page);
      }),
    );
  } finally {
    await context.close();
    await release();
  }
});

test("Confirm Uploads has only Documents Maximum size (10 MB to start) and the Shared file uploads section, with no photo or graphic quality, image dimension or image size field", async ({
  page,
}, testInfo) => {
  const release = await holdUploadSettings();
  try {
    await asSystemAdmin(page, () =>
      withSharedFilesOn(async () => {
        await page.goto(UPLOADS);
        const main = page.getByRole("main");
        await expect(main).toContainText(
          "What members can upload, and where shared files go. Images are always shrunk on the member's phone first, so they need no setting.",
        );
        await expect(main).toContainText("Documents");
        await expect(maximumSize(page)).toHaveValue("10");
        await expect(main).toContainText(
          "For PDFs and other files that aren't images. Anything bigger is refused, and the member is told why. Default: 10 MB, at most 100.",
        );
        await expect(uploadsSection(page)).toBeVisible();
        await expect(
          main.getByRole("button", { name: "Choose folder…" }),
        ).toBeVisible();
        for (const gone of [/^Quality/, /^Longest side/, /^Images/]) {
          await expect(
            main
              .getByRole("spinbutton", { name: gone })
              .or(main.getByRole("textbox", { name: gone })),
          ).toHaveCount(0);
        }
        await expect(main.getByText("Restore defaults")).toHaveCount(0);
        await expect(main).not.toContainText("Photo quality");
        await expect(main).not.toContainText("Longest side");
        await proven(page, testInfo, "uploads");
      }),
    );
  } finally {
    await release();
  }
});

test("Confirm a documents size outside 1 to 100 MB is refused with Enter a size from 1 to 100 MB. and a new one saves with Saved.", async ({
  page,
}, testInfo) => {
  const release = await holdUploadSettings();
  try {
    await asSystemAdmin(page, async () => {
      await page.goto(UPLOADS);
      for (const bad of ["0", "101"]) {
        await maximumSize(page).fill(bad);
        await click(page.getByRole("button", { name: "Save changes" }));
        await expect(page.getByRole("main")).toContainText(
          "Enter a size from 1 to 100 MB.",
        );
      }
      await proven(page, testInfo, "documents-refused");
      await page.goto(UPLOADS);
      await expect(maximumSize(page)).toHaveValue("10");

      try {
        await maximumSize(page).fill("25");
        await save(page);
        await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
        await page.goto(UPLOADS);
        await expect(maximumSize(page)).toHaveValue("25");
        await expectSummary(page, "Documents up to 25 MB");
      } finally {
        await page.goto(UPLOADS);
        await maximumSize(page).fill("10");
        await save(page);
      }
    });
  } finally {
    await release();
  }
});

test("Confirm uploads prepare photos at the fixed quality 80, whatever the settings", async ({
  page,
}) => {
  await asSystemAdmin(page, async () => {
    await page.goto("/test/uploads");
    await expect(page.getByText(/Photo level:/)).toContainText("quality 80");
  });
});

// The row's whole text, so an extra or missing part fails.
async function uploadsRowText(page: Page) {
  return atPhoneWidth(page, async () => {
    await page.goto("/system/settings");
    return (
      await page
        .getByRole("main")
        .getByText(/Documents up to/)
        .first()
        .innerText()
    ).replace(/\s+/g, " ");
  });
}

test("Confirm the Uploads row on a phone reads Documents up to 10 MB · No folder yet while shared files are on and no folder is chosen", async ({
  page,
}) => {
  const release = await holdUploadSettings();
  try {
    await asSystemAdmin(page, () =>
      withSharedFilesOn(async () => {
        expect(await uploadsRowText(page)).toBe(
          "Documents up to 10 MB · No folder yet",
        );
      }),
    );
  } finally {
    await release();
  }
});

test("Confirm the Uploads row on a phone reads only Documents up to 10 MB while shared files are off for everyone", async ({
  page,
}) => {
  const release = await holdUploadSettings();
  try {
    await asSystemAdmin(page, () =>
      withSharedFilesOn(async () => {
        expect(await uploadsRowText(page)).toBe("Documents up to 10 MB");
      }, "off"),
    );
  } finally {
    await release();
  }
});
