import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { seedMembers } from "@/server/db/seed.ts";
import { signIn, systemAdmin } from "./google";

// Photos and files with no outside account: the browser sends each to HQ's own
// address where a mock stands in for R2 or Google Drive, and the file picker is
// the mock's. It saves files of the made-up chapter, so
// it runs on a throwaway copy and never on the dev site itself.

const ADMIN = "riley.nguyen@example.test";
const HQ_FILES = "hq-files@example.test";

const drive = (page: Page) =>
  page.getByRole("region", { name: "Google Drive" });

/** Signs in on the mock's window and picks a file there. */
async function pick(page: Page, account: string, file: string) {
  const signingIn = page.getByRole("dialog", { name: "Mock sign-in" });
  await expect(
    signingIn.getByText("This is a mock, not Google."),
  ).toBeVisible();
  await expect(signingIn.getByLabel("Made-up account")).toHaveValue(account);
  await signingIn.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: file, exact: true }).click();
}

test("Confirm a profile photo is saved in the mock storage and shown from it", async ({
  page,
}) => {
  await signIn(page, ADMIN);
  const { id } = seedMembers.find(({ email }) => email === ADMIN)!;
  await page.goto(`/members/${id}/edit`);
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 600;
    const drawing = canvas.getContext("2d")!;
    drawing.fillStyle = "#ffe680";
    drawing.fillRect(0, 0, 600, 600);
    return canvas.toDataURL("image/jpeg").split(",")[1]!;
  });
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: /^(Add|Change) photo$/ }).click(),
  ]);
  await chooser.setFiles({
    name: "me.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(picture, "base64"),
  });
  const saved: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT") saved.push(new URL(request.url()).pathname);
  });
  await page
    .getByRole("dialog", { name: "Crop your photo" })
    .getByRole("button", { name: "Save photo" })
    .click();
  await expect(page.getByText("Photo saved.")).toBeVisible();
  expect(saved).toHaveLength(2);
  for (const path of saved)
    expect(path).toMatch(
      /^\/test\/mocks\/outside\/[^/]+\.r2\.cloudflarestorage\.com\//,
    );

  // The page shows it from there.
  await page.goto(`/members/${id}/edit`);
  const shown = page.locator('main img[src*="r2.cloudflarestorage.com"]');
  await expect
    .poll(() =>
      shown.first().evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.goto("/test/mocks");
  await expect(
    page
      .getByRole("list", { name: "Files HQ keeps" })
      .getByText("image/jpeg")
      .first(),
  ).toBeVisible();
});

test("Confirm a folder is picked for uploads, and a file sent there is added, shared and marked in the mock Drive", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const name = `Bylaws ${randomUUID().slice(0, 8)}`;
  await signIn(page, ADMIN);

  const system = await systemAdmin(browser, baseURL);
  try {
    await system.goto("/system/settings/uploads");
    const uploads = system.getByRole("region", { name: "Shared file uploads" });
    await uploads.getByRole("button", { name: "Choose folder…" }).click();
    await pick(system, HQ_FILES, "HQ uploads");
    // The page names no account's address: the folder shows as set up.
    await expect(
      uploads.getByText("In the chapter's shared drive"),
    ).toBeVisible();
    await expect(uploads.getByText("Not set up yet.")).toBeHidden();
  } finally {
    await system.context().close();
  }

  await page.goto("/files/manage");
  await page.getByRole("button", { name: "Add file", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add file" });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: `${name}.pdf`,
    mimeType: "application/pdf",
    // More than one piece of 256 KB.
    buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(700_000)]),
  });
  await expect(dialog.getByText("Uploaded to the chapter's Drive")).toBeVisible(
    { timeout: 30_000 },
  );
  await dialog.getByRole("button", { name: "Add file", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(name).first()).toBeVisible();

  await page.goto("/test/mocks");
  const file = drive(page)
    .getByRole("list", { name: "Files HQ made or was given" })
    .getByRole("listitem")
    .filter({ hasText: `${name}.pdf` });
  await expect(file).toContainText("700009 bytes");
  await expect(file).toContainText(`owned by ${HQ_FILES}`);
  await expect(file).toContainText("anyone with the link");
  await expect(file).toContainText("hqUpload: added");
});
