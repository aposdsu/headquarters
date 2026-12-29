import { randomUUID } from "node:crypto";
import {
  request as playwrightRequest,
  type Locator,
  type Page,
} from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { baseURL, LINK_PORT, r2URL } from "../support/ports";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  members,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createEvent } from "../../server/actions/events.ts";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { THIS_TERM, makeMember } from "./roster-helpers";
import { PNG } from "./link-test-pages";

// Files on events, screens: the Files field on the event form (/events/new and
// /events/{id}/edit), the Add file dialog, and the Files and Photos boxes on the
// event page (/events/{id}). The server rules are in event-files.test.ts
// (Vitest); the signed-out and switched-off answers of the download route are
// in event-files.switches-off.spec.ts.
//
// Pages come from the fake web (fake-link-server.ts, every host ending in
// .test) and uploads go from the browser to the fake R2 (fake-r2-server.ts).
// Each test makes its own organiser, member and event, because HQ limits link
// reads per member (20 in 10 minutes).
//
// The public surface these tests build to:
//   server/actions/event-files.ts  addEventFiles(db, actor, { eventId, files })
//     (used here to seed links; the test process reads the same fake web)
//   GET /events/{id}/files/{fileId}: a redirect to a one-hour download link for
//     an uploaded file, for a signed-in member who can see the event.
//
// What the tests expect on the screen (assumed where the design gives no exact
// accessible name):
// - the form's field is labelled "Files" with the hint "Flyers, documents,
//   photos or links. Members who can see the event can open them." and a
//   button "Add file";
// - the dialog is a role dialog named "Add file" with a segmented control whose
//   segments "Upload" and "Link" are radios, tabs or buttons; the file input is
//   the dialog's <input type="file"> (the one place a test finds an element by
//   its type, since the input is hidden behind the drop area);
// - an uploading row shows a progressbar; the dialog's green button is the one
//   named "Add file" / "Add 3 files" inside the dialog, and "Cancel" closes it;
// - the Link field is labelled "Link"; check rows are plain text;
// - a saved or added file's remove button is named "Remove <file name>" and its
//   confirmation is a dialog named "Remove <file name>?";
// - on the event page the boxes have headings "Files" and "Photos" whose
//   counter is text inside the heading's own box; file rows are links named
//   after the file, opening in a new tab; a photo tile is a link holding an <img>.

needsDatabase();

const tag = () => randomUUID().slice(0, 8);
const MAIN = (page: Page) => page.getByRole("main");
const article = () => `http://news.test/article?t=${tag()}`;
const TITLE = "Spring Food Drive Wrap-up";

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`),
});
const png = (name: string) => ({
  name,
  mimeType: "image/png",
  buffer: PNG,
});

async function makeRequirementNamed(name: string) {
  const [exec] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  const r = await createRequirement(
    getDb(),
    { memberId: exec!.id },
    { name, kind: "hours" },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return { id: r.data.id, name };
}

/** A member who may create events, signed in, with an event of their own. */
async function makeOrganiser(over: { starts?: string; ends?: string } = {}) {
  const t = tag();
  const member = await makeMember({ lastName: `Filer${t}`, signIn: true });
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
  const requirement = await makeRequirementNamed(`Service ${t}`);
  const made = await createEvent(
    db,
    { memberId: member.id },
    {
      title: `Files ${t}`,
      starts: over.starts ?? "2030-03-02T14:00",
      ends: over.ends ?? "2030-03-02T16:00",
      attendCredit: [{ requirementId: requirement.id, credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { member, eventId: made.data.id, title: `Files ${t}`, requirement };
}

/** Puts links on an event the way the app would, reading them from the fake web. */
async function seedLinks(
  memberId: string,
  eventId: string,
  urls: string[],
): Promise<void> {
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = `127.0.0.1:${LINK_PORT}`;
  const { addEventFiles } = await import("../../server/actions/event-files.ts");
  const r = await addEventFiles(
    getDb(),
    { memberId },
    { eventId, files: urls.map((url) => ({ type: "link", url })) },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Add file" });
const segment = (scope: Locator, name: string) =>
  scope
    .getByRole("radio", { name })
    .or(scope.getByRole("tab", { name }))
    .or(scope.getByRole("button", { name, exact: true }));
const greenButton = (page: Page, name: string | RegExp = "Add file") =>
  dialog(page).getByRole("button", { name });
const fileInput = (page: Page) => dialog(page).locator('input[type="file"]');

/** Opens the Add file dialog wherever the page has the button. */
async function openDialog(page: Page) {
  await click(page.getByRole("button", { name: "Add file" }).first());
  await expect(dialog(page)).toBeVisible();
}

/** Chooses files in the dialog and adds them once the green button allows it. */
async function addUploads(
  page: Page,
  files: { name: string; mimeType: string; buffer: Buffer }[],
) {
  await openDialog(page);
  await fileInput(page).setInputFiles(files);
  for (const f of files) {
    await expect(dialog(page).getByText(f.name).first()).toBeVisible();
  }
  const button = greenButton(
    page,
    files.length === 1 ? "Add file" : `Add ${files.length} files`,
  );
  // The button enables once the file has finished uploading to storage, a
  // server round trip that can pass the default wait under load.
  await expect(button).toBeEnabled({ timeout: 15_000 });
  await click(button);
  await expect(dialog(page)).toBeHidden();
}

async function addLink(page: Page, url: string) {
  await openDialog(page);
  await click(segment(dialog(page), "Link"));
  await dialog(page).getByLabel("Link", { exact: true }).fill(url);
  await expect(dialog(page).getByText("Anyone can open it")).toBeVisible();
  await click(greenButton(page));
  await expect(dialog(page)).toBeHidden();
}

/** Holds the browser's uploads to the fake R2 until `release` is called. */
async function holdUploads(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((ok) => (release = ok));
  await page.route(
    (url) => url.origin === r2URL,
    async (route) => {
      if (route.request().method() === "PUT") await gate;
      await route.continue();
    },
  );
  return release;
}

/** A box on the event page: a region named by its heading, with the counter inside. */
const filesHeading = (page: Page, name: "Files" | "Photos") =>
  MAIN(page).getByRole("region", { name, exact: true });
const counter = (page: Page, name: "Files" | "Photos", n: number) =>
  filesHeading(page, name).getByText(String(n), { exact: true }).first();

// ---- the event form ---------------------------------------------------------

test("Confirm the event form has a Files field with its hint and an Add file button, and Create event is never held up by it", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto("/events/new");
  const main = MAIN(page);
  await expect(main.getByText("Files", { exact: true }).first()).toBeVisible();
  await expect(
    main.getByText(
      "Flyers, documents, photos or links. Members who can see the event can open them.",
    ),
  ).toBeVisible();
  const add = main.getByRole("button", { name: "Add file" });
  await expect(add).toBeVisible();
  await expect(
    main.getByRole("button", { name: "Create event" }),
  ).toBeEnabled();

  // Files sit under the Description.
  const description = await main
    .getByRole("textbox", { name: "Description" })
    .boundingBox();
  const field = await add.boundingBox();
  expect(field!.y).toBeGreaterThan(description!.y);
  await shot(page, testInfo, "files-field");
});

test("Confirm the Add file dialog opens on Upload with an Upload and Link switch, says why a video or another wrong kind can't be added, and Cancel closes it without adding anything", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}/edit`);
  await openDialog(page);
  const d = dialog(page);
  await expect(d.getByRole("heading", { name: "Add file" })).toBeVisible();
  await expect(segment(d, "Upload")).toBeVisible();
  await expect(segment(d, "Link")).toBeVisible();
  await expect(fileInput(page)).toHaveCount(1);
  await shot(page, testInfo, "add-file-dialog");

  // The file window's filter can be switched to show every kind of file.
  await fileInput(page).setInputFiles({
    name: "Clip.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("Not a film."),
  });
  await expect(
    d.getByText("The app can't use videos. Choose a PNG, JPG or PDF."),
  ).toBeVisible();
  await fileInput(page).setInputFiles({
    name: "Notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Notes."),
  });
  await expect(
    d.getByText(
      "The app can't use this kind of file. Choose a PNG, JPG or PDF.",
    ),
  ).toBeVisible();

  // A picture the window doesn't take is the wrong kind, however big it is:
  // a smaller one wouldn't be taken either.
  await fileInput(page).setInputFiles({
    name: "Banner.webp",
    mimeType: "image/webp",
    buffer: Buffer.alloc(3 * 1024 * 1024),
  });
  // Each refused file keeps its row, so this is the text file's words again.
  await expect(
    d.getByText(
      "The app can't use this kind of file. Choose a PNG, JPG or PDF.",
    ),
  ).toHaveCount(2);
  await expect(d.getByText(/over 2 MB/)).toHaveCount(0);

  await fileInput(page).setInputFiles(pdf("Cancelled.pdf"));
  await expect(d.getByText("Cancelled.pdf").first()).toBeVisible();
  await click(d.getByRole("button", { name: "Cancel", exact: true }));
  await expect(d).toBeHidden();
  await expect(MAIN(page).getByText("Cancelled.pdf")).toHaveCount(0);

  // Reopening starts clean, on Upload.
  await openDialog(page);
  await expect(dialog(page).getByText("Cancelled.pdf")).toHaveCount(0);
  await click(
    dialog(page).getByRole("button", { name: "Cancel", exact: true }),
  );
  await click(MAIN(page).getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(new RegExp(`/events/${o.eventId}$`));
  await expect(MAIN(page).getByText("No files yet.")).toBeVisible();
});

test("Confirm choosing three files makes a row each, the button reads Add 3 files and waits until every upload is done", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}/edit`);
  const release = await holdUploads(page);
  await openDialog(page);
  const d = dialog(page);
  await fileInput(page).setInputFiles([
    pdf("One.pdf"),
    pdf("Two.pdf"),
    png("Three.png"),
  ]);
  for (const name of ["One.pdf", "Two.pdf", "Three.png"]) {
    await expect(d.getByText(name).first()).toBeVisible();
  }
  await expect(d.getByText(/^PDF · \d/).first()).toBeVisible();
  await expect(d.getByRole("progressbar").first()).toBeVisible();
  await expect(greenButton(page, "Add 3 files")).toBeDisabled();
  await shot(page, testInfo, "uploading-three");

  release();
  await expect(greenButton(page, "Add 3 files")).toBeEnabled();
  await click(greenButton(page, "Add 3 files"));
  await expect(d).toBeHidden();

  const main = MAIN(page);
  for (const name of ["One.pdf", "Two.pdf", "Three.png"]) {
    await expect(
      main.getByRole("button", { name: `Remove ${name}` }),
    ).toBeVisible();
  }
  // Nothing is saved until the form is.
  await click(main.getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(new RegExp(`/events/${o.eventId}$`));
  await expect(filesHeading(page, "Files")).toBeVisible();
  await expect(counter(page, "Files", 3)).toBeVisible();
  await expect(
    MAIN(page).getByRole("link", { name: /One\.pdf/ }),
  ).toBeVisible();
});

test("Confirm Create event is not disabled while a file uploads, and the new event keeps the files added in the dialog", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto("/events/new");
  const title = `Form files ${tag()}`;
  await page.getByLabel("Title").fill(title);
  const rows = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  const requirement = rows.getByLabel("Requirement").first();
  if (await requirement.evaluate((el) => el.tagName === "SELECT")) {
    await requirement.selectOption({ label: o.requirement.name });
  } else {
    await click(requirement);
    await page
      .getByRole("option", { name: o.requirement.name })
      .first()
      .click();
  }
  await rows.getByLabel("Credit", { exact: true }).first().fill("1h");

  await addLink(page, article());
  const release = await holdUploads(page);
  await openDialog(page);
  await fileInput(page).setInputFiles(pdf("Waiver.pdf"));
  await expect(dialog(page).getByRole("progressbar")).toBeVisible();
  await expect(greenButton(page)).toBeDisabled();
  release();
  await expect(greenButton(page)).toBeEnabled();
  await click(greenButton(page));
  await expect(dialog(page)).toBeHidden();

  const create = MAIN(page).getByRole("button", { name: "Create event" });
  await expect(create).toBeEnabled();
  await shot(page, testInfo, "form-with-files");
  await click(create);
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  await expect(counter(page, "Files", 2)).toBeVisible();
  await expect(
    MAIN(page).getByRole("link", { name: /Waiver\.pdf/ }),
  ).toBeVisible();
  await expect(
    MAIN(page).getByRole("link", { name: new RegExp(TITLE) }),
  ).toBeVisible();
});

test("Confirm switching between Upload and Link clears the side you left", async ({
  context,
  page,
}) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}/edit`);
  await openDialog(page);
  const d = dialog(page);
  await fileInput(page).setInputFiles(pdf("Gone.pdf"));
  await expect(d.getByText("Gone.pdf").first()).toBeVisible();

  await click(segment(d, "Link"));
  await expect(d.getByText("Gone.pdf")).toHaveCount(0);
  const field = d.getByLabel("Link", { exact: true });
  await expect(field).toHaveAttribute(
    "placeholder",
    "Paste a link to a file or page",
  );
  await field.fill(article());
  await expect(d.getByText("Anyone can open it")).toBeVisible();

  await click(segment(d, "Upload"));
  await click(segment(d, "Link"));
  await expect(d.getByLabel("Link", { exact: true })).toHaveValue("");
  await expect(d.getByText("Anyone can open it")).toHaveCount(0);
  await expect(greenButton(page)).toBeDisabled();
});

// ---- the Link side ----------------------------------------------------------

test("Confirm a link anyone can open shows its row and Anyone can open it, and adds as a link that opens in a new tab", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}/edit`);
  await openDialog(page);
  const d = dialog(page);
  await click(segment(d, "Link"));
  await expect(greenButton(page)).toBeDisabled();
  const url = article();
  await d.getByLabel("Link", { exact: true }).fill(url);
  await expect(d.getByText(TITLE).first()).toBeVisible();
  await expect(d.getByText("Web page · news.test")).toBeVisible();
  await expect(d.getByText("Anyone can open it")).toBeVisible();
  await expect(greenButton(page)).toBeEnabled();
  await shot(page, testInfo, "link-passed");
  await click(greenButton(page));
  await expect(d).toBeHidden();

  const main = MAIN(page);
  await expect(main.getByText("Web page · news.test")).toBeVisible();
  await click(main.getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(new RegExp(`/events/${o.eventId}$`));
  const row = MAIN(page).getByRole("link", { name: new RegExp(TITLE) });
  await expect(row).toHaveAttribute("href", url);
  await expect(row).toHaveAttribute("target", "_blank");
});

test("Confirm a link that can't be opened says what is wrong and what to do, and cannot be added", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}/edit`);
  await openDialog(page);
  const d = dialog(page);
  await click(segment(d, "Link"));
  const field = d.getByLabel("Link", { exact: true });
  const cases: [string, string, string][] = [
    [
      `http://news.test/status/401?t=${tag()}`,
      "It asks people to sign in.",
      "Share it so anyone with the link can view, then paste it again.",
    ],
    [
      `http://news.test/to-google?t=${tag()}`,
      "It asks people to sign in.",
      "Share it so anyone with the link can view, then paste it again.",
    ],
    [
      `http://news.test/status/404?t=${tag()}`,
      "That page doesn't exist.",
      "Check the link, or ask whoever sent it for a new one.",
    ],
    [
      `http://news.test/status/500?t=${tag()}`,
      "The app couldn't reach it.",
      "Check the link and try again.",
    ],
    [
      "just some words",
      "That isn't a link.",
      "Paste a whole address, starting with https://.",
    ],
  ];
  for (const [url, first, second] of cases) {
    await field.fill(url);
    await expect(d.getByText(first)).toBeVisible();
    await expect(d.getByText(second)).toBeVisible();
    await expect(d.getByText("Anyone can open it")).toHaveCount(0);
    await expect(greenButton(page)).toBeDisabled();
  }
  await shot(page, testInfo, "link-failed");
});

// ---- removing from the form -------------------------------------------------

test("Confirm a file added since the form opened goes at once, and a link added since then goes with the toast Link removed.", async ({
  context,
  page,
}) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}/edit`);
  await addUploads(page, [pdf("Draft.pdf")]);
  await addLink(page, article());

  const main = MAIN(page);
  await click(main.getByRole("button", { name: "Remove Draft.pdf" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    main.getByRole("button", { name: "Remove Draft.pdf" }),
  ).toHaveCount(0);

  await click(main.getByRole("button", { name: `Remove ${TITLE}` }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Link removed.")).toBeVisible();
  await expect(main.getByText("Web page · news.test")).toHaveCount(0);

  await click(main.getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(new RegExp(`/events/${o.eventId}$`));
  await expect(MAIN(page).getByText("No files yet.")).toBeVisible();
});

test("Confirm removing a saved file from the form asks first, and Cancel keeps it", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}`);
  await addUploads(page, [pdf("Flyer.pdf")]);
  // The saved file shows once the refreshed page arrives: a server round trip.
  await expect(
    MAIN(page).getByRole("link", { name: /Flyer\.pdf/ }),
  ).toBeVisible({ timeout: 15_000 });

  await page.goto(`/events/${o.eventId}/edit`);
  const remove = MAIN(page).getByRole("button", { name: "Remove Flyer.pdf" });
  await click(remove);
  const confirm = page.getByRole("dialog", { name: "Remove Flyer.pdf?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByText("It's deleted for everyone.")).toBeVisible();
  await shot(page, testInfo, "remove-saved-file");
  await click(confirm.getByRole("button", { name: "Cancel", exact: true }));
  await expect(confirm).toBeHidden();
  await expect(remove).toBeVisible();

  await click(remove);
  const again = page.getByRole("dialog", { name: "Remove Flyer.pdf?" });
  await click(again.getByRole("button", { name: "Remove file" }));
  // The modal dialog hides the page behind it, so wait for it to close
  // (the delete finished) before leaving the page.
  await expect(again).toBeHidden();
  // The refreshed page can arrive after the dialog closes: a server round trip.
  await expect(remove).toHaveCount(0, { timeout: 15_000 });
  await page.goto(`/events/${o.eventId}`);
  await expect(MAIN(page).getByText("No files yet.")).toBeVisible();
});

// ---- the event page ---------------------------------------------------------

test("Confirm the organiser sees the Files box under the sign-up list with a counter, rows that open in a new tab, Add file and a trash button on each", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  const url = article();
  await seedLinks(o.member.id, o.eventId, [url]);
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}`);
  await addUploads(page, [pdf("Flyer.pdf")]);

  const main = MAIN(page);
  await expect(filesHeading(page, "Files")).toBeVisible();
  await expect(counter(page, "Files", 2)).toBeVisible();
  const upload = main.getByRole("link", { name: /Flyer\.pdf/ });
  await expect(upload).toHaveAttribute(
    "href",
    new RegExp(`/events/${o.eventId}/files/[0-9a-f-]{36}$`),
  );
  await expect(upload).toHaveAttribute("target", "_blank");
  await expect(main.getByText(/^PDF · \d/)).toBeVisible();
  const link = main.getByRole("link", { name: new RegExp(TITLE) });
  await expect(link).toHaveAttribute("href", url);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(main.getByText("Web page · news.test")).toBeVisible();
  await expect(
    main.getByRole("button", { name: "Add file" }).first(),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: "Remove Flyer.pdf" }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: `Remove ${TITLE}` }),
  ).toBeVisible();
  await shot(page, testInfo, "files-box");

  // Sign-up list first, then Files.
  const list = await main
    .getByText("Signed up", { exact: false })
    .first()
    .boundingBox();
  const box = await filesHeading(page, "Files").boundingBox();
  expect(box!.y).toBeGreaterThan(list!.y);
});

test("Confirm the organiser removes an uploaded file after the confirmation, and its link stops working", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}`);
  await addUploads(page, [pdf("Flyer.pdf")]);
  const href = await MAIN(page)
    .getByRole("link", { name: /Flyer\.pdf/ })
    .getAttribute("href");

  await click(MAIN(page).getByRole("button", { name: "Remove Flyer.pdf" }));
  const confirm = page.getByRole("dialog", { name: "Remove Flyer.pdf?" });
  await expect(confirm.getByText("It's deleted for everyone.")).toBeVisible();
  await shot(page, testInfo, "remove-confirmation");
  await click(confirm.getByRole("button", { name: "Remove file" }));
  // The modal dialog hides the page behind it, so wait for it to close
  // (the delete finished) before checking the link or fetching its address.
  await expect(confirm).toBeHidden();
  // The refreshed page can arrive after the dialog closes: a server round trip.
  await expect(
    MAIN(page).getByRole("link", { name: /Flyer\.pdf/ }),
  ).toHaveCount(0, { timeout: 15_000 });
  const gone = await context.request.get(href!, { maxRedirects: 0 });
  expect(gone.status()).toBe(404);
});

test("Confirm an organiser with no files sees No files yet. and Add file, and a member sees no Files box until there is one", async ({
  browser,
  context,
  page,
}) => {
  const o = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}`);
  await expect(filesHeading(page, "Files")).toBeVisible();
  await expect(MAIN(page).getByText("No files yet.")).toBeVisible();
  await expect(
    MAIN(page).getByRole("button", { name: "Add file" }).first(),
  ).toBeVisible();

  const reader = await makeMember({ lastName: `Reader${tag()}`, signIn: true });
  const other = await browser.newContext();
  try {
    await signIn(other, reader.email);
    const mine = await other.newPage();
    await mine.goto(`/events/${o.eventId}`);
    await expect(
      MAIN(mine).getByRole("heading", { level: 1, name: o.title }),
    ).toBeVisible();
    await expect(filesHeading(mine, "Files")).toHaveCount(0);
    await expect(filesHeading(mine, "Photos")).toHaveCount(0);
    await expect(mine.getByText("No files yet.")).toHaveCount(0);

    await seedLinks(o.member.id, o.eventId, [article()]);
    await mine.reload();
    await expect(filesHeading(mine, "Files")).toBeVisible();
    await expect(
      MAIN(mine).getByRole("link", { name: new RegExp(TITLE) }),
    ).toBeVisible();
    await expect(
      MAIN(mine).getByRole("button", { name: "Add file" }),
    ).toHaveCount(0);
    await expect(
      MAIN(mine).getByRole("button", { name: /^Remove / }),
    ).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test("Confirm an image added after the event has started shows in a Photos box with a counter, and a PDF stays in Files", async ({
  context,
  page,
}, testInfo) => {
  const o = await makeOrganiser({
    starts: "2020-03-02T14:00",
    ends: "2020-03-02T16:00",
  });
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}`);
  await addUploads(page, [png("Crew.png"), pdf("Sign-in.pdf")]);

  const main = MAIN(page);
  await expect(filesHeading(page, "Photos")).toBeVisible();
  await expect(counter(page, "Photos", 1)).toBeVisible();
  await expect(counter(page, "Files", 1)).toBeVisible();
  await expect(main.getByRole("link", { name: /Sign-in\.pdf/ })).toBeVisible();
  await expect(
    main
      .getByRole("link")
      .filter({ has: page.locator("img") })
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "photos-box");
});

test("Confirm an uploaded file opens through the event's own link, which redirects a member who can see the event to a download and answers not found to everyone else", async ({
  browser,
  context,
  page,
}) => {
  const o = await makeOrganiser();
  const second = await makeOrganiser();
  await signIn(context, o.member.email);
  await page.goto(`/events/${o.eventId}`);
  await addUploads(page, [pdf("Flyer.pdf")]);
  const href = await MAIN(page)
    .getByRole("link", { name: /Flyer\.pdf/ })
    .getAttribute("href");
  const fileId = href!.split("/").pop()!;

  const redirect = await context.request.get(href!, { maxRedirects: 0 });
  expect([302, 307]).toContain(redirect.status());
  const location = new URL(redirect.headers()["location"]!);
  expect(location.origin).toBe(r2URL);
  const bytes = await fetch(location);
  expect(bytes.status).toBe(200);
  expect((await bytes.text()).startsWith("%PDF-1.4")).toBe(true);

  // Any member who can see the event is sent there too.
  const reader = await makeMember({ lastName: `Reader${tag()}`, signIn: true });
  const other = await browser.newContext();
  try {
    await signIn(other, reader.email);
    const seen = await other.request.get(href!, { maxRedirects: 0 });
    expect([302, 307]).toContain(seen.status());
  } finally {
    await other.close();
  }

  // Signed out, and through another event, it isn't found.
  const stranger = await playwrightRequest.newContext({ baseURL });
  try {
    const signedOut = await stranger.get(href!, { maxRedirects: 0 });
    expect(signedOut.status()).not.toBe(200);
    expect(signedOut.headers()["location"] ?? "").not.toContain(r2URL);
  } finally {
    await stranger.dispose();
  }
  const wrongEvent = await context.request.get(
    `/events/${second.eventId}/files/${fileId}`,
    { maxRedirects: 0 },
  );
  expect(wrongEvent.status()).toBe(404);
});
