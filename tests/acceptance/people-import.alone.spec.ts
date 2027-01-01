import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { setAccess } from "../support/google-accounts";
import { makeInviter, memberRow, tag } from "./invitations-helpers";
import {
  chooseFile,
  columnSelect,
  csv,
  csvFile,
  expectStep,
  holdImportLock,
  IMPORT,
  importThroughTheScreens,
  main,
  matchColumn,
  next,
  openImport,
  previewRow,
  queuedKindsFor,
  settledLabel,
  toPreview,
} from "./people-import-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

// Imports that have to wait for one that is still saving, and one while HQ
// can't send email. The waiting tests hold the one lock every preview and import
// in the database waits for, and the other disconnects the sending account, so
// they run alone: beside other tests they would make those fail.

needsDatabase();

const STILL_SAVING = "An import is still saving. Try again in a minute.";
// The page gives up after 15 seconds of waiting.
const GIVES_UP = { timeout: 30_000 };

const held: (() => Promise<void>)[] = [];
async function hold() {
  const release = await holdImportLock();
  held.push(release);
  return release;
}
// Also after a failure or a timeout, or every later import would wait.
test.afterEach(async () => {
  while (held.length) await held.pop()!();
});

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("Confirm a preview or an import that waits too long for one still saving says so, stays on its step with the file and matches, and works when pressed again", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const t = tag();
  const officer = await makeInviter(`Waiter${t}`);
  const email = `waited-${t}@example.test`;
  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(
    page,
    csvFile(
      csv([
        ["Who", "Contact"],
        [`Waited Person${t}`, email],
      ]),
    ),
  );
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
  await matchColumn(page, "Who", "Name");
  await matchColumn(page, "Contact", "Email");
  const toast = page.getByText(STILL_SAVING).first();

  let release = await hold();
  await next(page, "Preview import");
  await expect(button(page, "Checking…")).toBeVisible();
  await expect(toast).toBeVisible(GIVES_UP);
  await expect(button(page, "Preview import")).toBeEnabled();
  await expectStep(page, 2, "Match columns");
  await settledLabel(columnSelect(page, "Who")).toBe("Name");
  await settledLabel(columnSelect(page, "Contact")).toBe("Email");
  await shot(page, testInfo, "preview-still-saving");
  await release();

  // An error toast stays until dismissed; the next one must be a new one.
  await click(button(page, "Dismiss"));
  await expect(page.getByText(STILL_SAVING)).toHaveCount(0);
  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");

  release = await hold();
  await next(page, "Import 1 person");
  await expect(button(page, "Importing…")).toBeVisible();
  await expect(toast).toBeVisible(GIVES_UP);
  await expect(button(page, "Import 1 person")).toBeEnabled();
  await expectStep(page, 3, "Check the preview");
  await expect(previewRow(page, `Waited Person${t}`)).toBeVisible();
  expect(await memberRow(email), "nothing was saved").toHaveLength(0);
  await shot(page, testInfo, "import-still-saving");
  await release();

  await next(page, "Import 1 person");
  await expect(
    page.getByText("1 person imported", { exact: true }),
  ).toBeVisible();
  expect(await memberRow(email)).toHaveLength(1);
});

test("Confirm going Back during an import and choosing another file leaves that file in place, names the first file when its import ends, and then imports the second", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const t = tag();
  const officer = await makeInviter(`Waiter${t}`);
  const fileFor = (which: string) => {
    const name = `${which}-${t}.csv`;
    const person = `${which} Person${t}`;
    const email = `${which}-${t}@example.test`;
    const file = csvFile(
      csv([
        ["Name", "Email"],
        [person, email],
      ]),
      name,
    );
    return { name, person, email, file };
  };
  const spring = fileFor("Spring");
  const fall = fileFor("Fall");
  await signIn(context, officer.email);
  await openImport(page);
  await toPreview(page, spring.file);

  // The waiting import gives up after a while, so nothing slow happens here:
  // the history moves directly, without the checks a page.goBack runs.
  const release = await hold();
  await next(page, "Import 1 person");
  await expect(button(page, "Importing…")).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expectStep(page, 2, "Match columns");
  await page.evaluate(() => window.history.back());
  await expectStep(page, 1, "Choose a file");
  await chooseFile(page, fall.file);
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
  await release();

  await expect(
    page.getByText(`1 person imported from ${spring.name}.`),
  ).toBeVisible();
  await expectStep(page, 2, "Match columns");
  await expect(button(page, "Preview import")).toBeEnabled();
  await expect(button(page, "Importing…")).toHaveCount(0);
  await expect(
    page.getByText("1 person imported", { exact: true }),
  ).toHaveCount(0);
  await shot(page, testInfo, "first-import-ends-on-second-file");
  expect(await memberRow(spring.email)).toHaveLength(1);

  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");
  await expect(previewRow(page, fall.person)).toBeVisible();
  await expect(button(page, "Import 1 person")).toBeEnabled();
  await next(page, "Import 1 person");
  await expect(
    page.getByText("1 person imported", { exact: true }),
  ).toBeVisible();
  expect(await memberRow(fall.email)).toHaveLength(1);
});

test("Confirm a preview that answers after the officer has gone Back, removed the file or changed a match leaves them where they are", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const t = tag();
  const officer = await makeInviter(`Waiter${t}`);
  const name = `late-${t}.csv`;
  const person = `Late Preview${t}`;
  const file = csvFile(
    csv([
      ["Name", "Email"],
      [person, `late-preview-${t}@example.test`],
    ]),
    name,
  );
  const toColumns = async () => {
    await openImport(page);
    await chooseFile(page, file);
    await next(page, "Match columns");
    await expectStep(page, 2, "Match columns");
  };
  // Presses "Preview import" while an import is still saving, so it isn't
  // answered until the returned function is called, which waits for the answer.
  // The server gives up after a while: nothing slow may happen in between.
  const askForPreview = async () => {
    const release = await hold();
    const answer = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === IMPORT,
    );
    answer.catch(() => {});
    await next(page, "Preview import");
    await expect(button(page, "Checking…")).toBeVisible();
    return async () => {
      await release();
      await (await answer).finished();
      // The page reads the answer just after it arrives. Nothing on screen
      // says when, so let it draw twice before looking.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
    };
  };
  // Directly, without the checks a page.goBack runs, which take a while.
  const goBack = async () => {
    await page.evaluate(() => window.history.back());
    await expectStep(page, 1, "Choose a file");
  };
  await signIn(context, officer.email);

  // Back to the first step while it's being checked.
  await toColumns();
  let answered = await askForPreview();
  await goBack();
  await answered();
  await expectStep(page, 1, "Choose a file");
  await expect(main(page).getByText(name)).toBeVisible();
  await next(page, "Match columns");
  await expect(button(page, "Preview import")).toBeEnabled();
  await expectStep(page, 2, "Match columns");

  // A column's match changed while it's being checked.
  await toColumns();
  answered = await askForPreview();
  await matchColumn(page, "Email", "Don't import");
  await answered();
  await expect(button(page, "Preview import")).toBeEnabled();
  await expectStep(page, 2, "Match columns");
  await settledLabel(columnSelect(page, "Email")).toBe("Don't import");
  await shot(page, testInfo, "late-preview-dropped");
  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");
  await expect(
    previewRow(page, person).getByText("No email", { exact: true }),
  ).toBeVisible();

  // The file removed after going Back.
  await toColumns();
  answered = await askForPreview();
  await goBack();
  await click(button(page, `Remove ${name}`));
  await answered();
  await expectStep(page, 1, "Choose a file");
  await expect(main(page).getByText(name)).toHaveCount(0);
  // A new file starts as usual, on a page that hasn't moved.
  await chooseFile(page, file);
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
});

test("Confirm with the sending account stopped an import still finishes, says they aren't invited yet, and sends nobody an email", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Stopped${t}`);
  const people = [1, 2].map((i) => ({
    name: `Held Up${i}${t}`,
    email: `held-up-${i}-${t}@example.test`,
  }));
  await setAccess(getDb(), "sending", { brokenAt: new Date() });
  await signIn(context, officer.email);
  try {
    await importThroughTheScreens(page, people);
    await expect(page.getByText("2 people imported")).toBeVisible();
    await expect(
      page.getByText(
        "They aren't invited yet. Send their invitations from Membership › Invitations.",
      ),
    ).toBeVisible();
    await expect(page.getByText(/Email isn't working/)).toHaveCount(0);
    for (const { email } of people) {
      const [made] = await memberRow(email);
      expect(made).toBeTruthy();
      expect(await queuedKindsFor(made!.id)).toEqual([]);
    }
    await shot(page, testInfo, "people-imported-email-stopped");
  } finally {
    await setAccess(getDb(), "sending");
  }
});
