// Helpers for the specs that upload to Drive as HQ's files account. Not a test file.
//
// The files account's connection, its address (`filesEmail`) and the upload folder
// (`sharedFileUploadFolderId`) are one set for the whole chapter, so a spec that
// needs them runs apart from all others (*.alone.spec.ts) and uses this `test`: it
// holds the Google connection lock, starts with none of the three set, and puts
// back what was there. Everything about Google is the fake's
// (fake-google-server.ts, through fake-drive-uploads.ts).
//
// What the tests expect on the screen (assumed where the design gives no exact
// accessible name):
// - the Add file dialog's switch is a radio group with radios "Upload" and "Link";
// - the Upload side holds one <input type="file">, for one file;
// - a dialog's progress is the text "Uploading… 45%", and once done "Uploaded to the
//   chapter's Drive";
// - Settings › Uploads has a region (a section) named "Shared file uploads".
import type { Locator, Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  googleConnections,
  sharedFiles,
} from "../../server/db/schema.ts";
import { googleURL } from "../support/ports";
import { DRIVE_FILE_SCOPE, fakeDrive } from "./fake-drive-uploads.ts";
import { expect, test as googleTest } from "./google-connection-helpers";
import { click } from "./shell-helpers";
import { slugOf } from "./shared-files-helpers";

export const drive = fakeDrive(googleURL);

const SETTINGS = ["filesEmail", "sharedFileUploadFolderId"];

export const test = googleTest.extend<{ uploadSettings: void }>({
  uploadSettings: [
    async ({ hqGoogle }, use) => {
      void hqGoogle;
      const db = getDb();
      const ours = inArray(chapterSettings.name, SETTINGS);
      const before = await db.select().from(chapterSettings).where(ours);
      await db.delete(chapterSettings).where(ours);
      try {
        await use();
      } finally {
        await db.delete(chapterSettings).where(ours);
        if (before.length) await db.insert(chapterSettings).values(before);
      }
    },
    { auto: true },
  ],
});

export async function setSetting(
  name: "filesEmail" | "sharedFileUploadFolderId",
  value: string,
) {
  await getDb()
    .insert(chapterSettings)
    .values({ name, value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
}

export async function uploadFolderNow() {
  const [row] = await getDb()
    .select()
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "sharedFileUploadFolderId"));
  return row?.value ?? null;
}

/** Connects HQ's files account as `email`, which the fake Google answers for. */
export async function connectFiles(email: string) {
  const { saveGoogleConnection } =
    await import("../../server/google/tokens.ts");
  await saveGoogleConnection(
    getDb(),
    {
      account: "files" as Parameters<typeof saveGoogleConnection>[1]["account"],
      email,
      refreshToken: `refresh-${email}`,
      scopes: [DRIVE_FILE_SCOPE],
    },
    // The app servers' own key, from playwright.config.ts.
    {
      GOOGLE_TOKEN_ENCRYPTION_KEY:
        "ZTJlLW9ubHktMzItYnl0ZXMta2V5LWZvci10ZXN0cyE=",
    },
  );
}

/** Google ended HQ's access to the files account at this moment. */
export async function breakFiles(at: Date) {
  await getDb()
    .update(googleConnections)
    .set({ brokenAt: at })
    .where(eq(googleConnections.account, "files"));
}

/** Everything uploads need: the files account connected and its folder chosen. */
export async function setUpUploads(mark: string) {
  const email = `files-${mark}@example.test`;
  await setSetting("filesEmail", email);
  await connectFiles(email);
  const folder = await drive.folder();
  await setSetting("sharedFileUploadFolderId", folder);
  return { email, folder };
}

/** A file uploaded a while ago: in the upload folder, open to anyone, and in the list. */
export async function seedUploaded(f: {
  name: string;
  addedBy: string;
  folder: string;
}) {
  const parent = await drive.file(f.folder);
  const long = new Date("2026-01-05T20:00:00Z");
  const driveId = await drive.put({
    name: f.name,
    anyone: true,
    parents: [f.folder],
    driveId: parent!.driveId,
    createdTime: long.toISOString(),
    modifiedTime: long.toISOString(),
  });
  const url = `https://drive.google.com/file/d/${driveId}/view`;
  const [row] = await getDb()
    .insert(sharedFiles)
    .values({
      key: `drive:${driveId}`,
      url,
      name: f.name,
      title: f.name,
      kind: "pdf",
      site: "drive.google.com",
      driveFileId: driveId,
      addedByMemberId: f.addedBy,
      addedAt: long,
      fileCreatedAt: long,
      fileModifiedAt: long,
      uploaded: true,
      slug: slugOf(f.name),
    })
    .returning({ id: sharedFiles.id });
  return { id: row!.id, driveId, url };
}

/** The list's row for the file with this name, as the table holds it. */
export async function rowNamed(name: string) {
  const [row] = await getDb()
    .select()
    .from(sharedFiles)
    .where(eq(sharedFiles.name, name));
  return row ?? null;
}

/** Presses Add file and answers the dialog, on the side it opens on. */
export async function openAddFile(page: Page, path = "/files/manage") {
  await page.goto(path);
  await click(page.getByRole("button", { name: "Add file", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Add file" });
  await expect(dialog).toBeVisible();
  return dialog;
}

export const side = (dialog: Locator, name: "Upload" | "Link") =>
  dialog.getByRole("radio", { name, exact: true });

export const fileInput = (dialog: Locator) =>
  dialog.locator('input[type="file"]');

export const pdfFile = (name: string, buffer: Buffer) => ({
  name,
  mimeType: "application/pdf",
  buffer,
});

export const uploading = (scope: Locator) =>
  scope.getByText(/Uploading… \d{1,3}%/);

export const uploadDone = (scope: Locator) =>
  scope.getByText("Uploaded to the chapter's Drive");

export const NOT_SET_UP =
  "Uploads aren't set up yet. Ask the system admin to choose where HQ keeps them. You can attach a link instead.";

/** The Shared file uploads section on the system admin's Uploads settings. */
export const uploadsSection = (page: Page) =>
  page.getByRole("region", { name: "Shared file uploads" });
