// Uploading a shared file from HQ, on screen: the Add file dialog's Upload side, a
// new version of an uploaded file, and the system admin choosing the folder uploads
// go in. What the server refuses is in shared-files-upload.test.ts (Vitest).
//
// Drive is the fake Google's (fake-google-server.ts). It lets a page send bytes only
// to a session that HQ's server started with HQ's own address, as Google does, so an
// upload that finishes here proves that too. HQ has one files account and one upload
// folder, so this file runs apart from the others (shared-files-upload-helpers.ts).
import { open } from "node:fs/promises";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { googleURL } from "../support/ports";
import { checkAccessibility } from "../support/test";
import { MB, sha256 } from "./fake-drive-uploads.ts";
import { SERVER_ACCOUNTS } from "../support/google-accounts";
import { expect } from "./google-connection-helpers";
import {
  MAIN,
  addButton,
  addIsOff,
  dayWord,
  driveWrites,
  entries,
  fileIdNamed,
  folderOfFile,
  makeMember,
  makeOfficer,
  notificationCount,
  otherBrowser,
  pickerLog,
  rowFor,
  searchBox,
  seedFile,
  seedFolder,
  setPicker,
  tag,
  tellAboutAddedFile,
} from "./shared-files-helpers";
import {
  NOT_SET_UP,
  breakFiles,
  drive,
  fileInput,
  openAddFile,
  pdfFile,
  rowNamed,
  seedUploaded,
  restoreFiles,
  setUpUploads,
  side,
  test,
  uploadDone,
  uploadFolderNow,
  uploading,
  uploadsSection,
} from "./shared-files-upload-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { onePagePdf } from "./test-files.ts";

needsDatabase();
test.beforeEach(() => test.setTimeout(120_000));

const UPLOADS = "/system/settings/uploads";
const HINT = "PDFs, images, and Word, Excel and PowerPoint files, up to 50 MB.";

/** A PDF of this many bytes. */
const pdfOf = (size: number, text = "Spring formal flyer") => {
  const page = onePagePdf(text);
  return Buffer.concat([page, Buffer.alloc(Math.max(0, size - page.length))]);
};

test("Confirm Add file opens on Upload for an officer with no position account, with no separate Upload file button, and a member without 'manage shared files' has no button", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await setUpUploads();
  // Not a name with "Upload" in it: phones have a button named after the officer.
  const officer = await makeOfficer(`Filer${t}`);
  await signIn(context, officer.email);
  const dialog = await openAddFile(page);
  await expect(side(dialog, "Upload")).toBeChecked();
  await expect(side(dialog, "Link")).not.toBeChecked();
  await expect(dialog.getByText(HINT)).toBeVisible();
  await expect(fileInput(dialog)).toHaveCount(1);
  await expect(fileInput(dialog)).not.toHaveAttribute("multiple");
  if (isPhone(page))
    await expect(
      dialog.getByRole("button", { name: /^Choose (a )?file$/ }),
    ).toBeVisible();
  else
    await expect(dialog.getByText(/Drag (a file|files) here or/)).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await addIsOff(dialog);
  await checkAccessibility(page);
  await shot(page, testInfo, "opens-on-upload");
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /Upload/ })).toHaveCount(0);

  const member = await makeMember({ lastName: `Plain${t}`, signIn: true });
  const theirs = await otherBrowser(context, member.email);
  try {
    const mine = await theirs.newPage();
    for (const path of ["/files", "/files/manage"]) {
      await mine.goto(path);
      await expect(
        mine.getByRole("button", { name: /Add file|Upload/ }),
        path,
      ).toHaveCount(0);
    }
  } finally {
    await theirs.close();
  }
});

test("Confirm a PDF an officer uploads goes straight from the browser to Google with its progress shown, and Add file puts it in the list for every member, open to anyone with the link, and notifies them", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { folder } = await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  const reader = await makeMember({ lastName: `Reader${t}`, signIn: true });
  await signIn(context, officer.email);
  const name = `Spring formal flyer ${t}`;
  const content = pdfOf(2.4 * MB);

  const sentTo: { origin: string; size: number }[] = [];
  page.on("request", (request) => {
    const size = Number(request.headers()["content-length"] ?? 0);
    const body = request.postDataBuffer()?.length ?? 0;
    sentTo.push({
      origin: new URL(request.url()).origin,
      size: Math.max(size, body),
    });
  });

  await drive.mode(t, "hold", MB);
  const dialog = await openAddFile(page);
  try {
    await fileInput(dialog).setInputFiles(pdfFile(`${name}.pdf`, content));
    await expect(uploading(dialog)).toBeVisible();
    await expect(dialog.getByText(`${name}.pdf`)).toBeVisible();
    await expect(dialog.getByText("PDF · 2.4 MB")).toBeVisible();
    await expect(
      dialog.getByRole("textbox", { name: "Name in APO App" }),
    ).toHaveValue(name);
    await expect(
      dialog.getByText("Only changes the name in APO App."),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        "The app keeps it in the chapter's Drive, where anyone with the link can open it. Every member gets a notification.",
      ),
    ).toBeVisible();
    await addIsOff(dialog);
    await checkAccessibility(page);
    await shot(page, testInfo, "uploading");
  } finally {
    await drive.mode(t, "ok");
  }

  await expect(uploadDone(dialog)).toBeVisible();
  await expect(uploading(dialog)).toHaveCount(0);
  await expect(addButton(dialog)).toBeEnabled();
  expect(await rowNamed(name), "nothing is added yet").toBeNull();
  await shot(page, testInfo, "uploaded");
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added ${name}. Members will be notified.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(rowFor(page, name)).toBeVisible();
  await expect(rowFor(page, name)).toContainText("PDF");
  await expect(rowFor(page, name)).toContainText(officer.lastName);
  await shot(page, testInfo, "added");

  // Every byte went to Google, and none of the file to HQ's server.
  const sessions = await drive.uploads(t);
  expect(sessions).toHaveLength(1);
  expect(sessions[0]).toMatchObject({
    state: "done",
    parents: [folder],
    origin: new URL(page.url()).origin,
  });
  const file = (await drive.file(sessions[0]!.fileId!))!;
  expect(file.sha256).toBe(sha256(content));
  expect(file.anyone).toBe(true);
  for (const { origin, size } of sentTo)
    if (origin !== googleURL)
      expect(size, `sent to ${origin}`).toBeLessThan(MB / 2);

  const row = (await rowNamed(name))!;
  expect(row).toMatchObject({
    driveFileId: file.id,
    resourceKey: file.resourceKey,
    uploaded: true,
    addedByMemberId: officer.id,
  });

  const theirs = await otherBrowser(context, reader.email);
  try {
    const mine = await theirs.newPage();
    await mine.goto("/files");
    await expect(rowFor(mine, name)).toBeVisible();
    await tellAboutAddedFile(name);
    await mine.goto("/notifications");
    await expect(
      MAIN(mine).getByText(new RegExp(`added\\s+${name}\\s+to shared files`)),
    ).toBeVisible();
  } finally {
    await theirs.close();
  }
});

test("Confirm a file uploaded from inside a folder on Manage shared files lands in that folder", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const rush = await seedFolder({
    name: `Rush week ${t}`,
    createdBy: officer.id,
  });
  const dialog = await openAddFile(page, `/files/manage/${rush.slug}`);
  const name = `Agenda ${t}`;
  await fileInput(dialog).setInputFiles(pdfFile(`${name}.pdf`, pdfOf(2000)));
  await expect(uploadDone(dialog)).toBeVisible();
  // The name in the app can be changed before it's added.
  const renamed = `Rush agenda ${t}`;
  await dialog.getByRole("textbox", { name: "Name in APO App" }).fill(renamed);
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added ${renamed}. Members will be notified.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(entries(page, renamed)).toHaveCount(1);
  await shot(page, testInfo, "uploaded-in-folder");
  expect(await folderOfFile(await fileIdNamed(renamed))).toBe(rush.id);
});

test("Confirm a file over 50 MB, or of a kind HQ doesn't take, is refused as soon as it's chosen, before anything is sent, and Choose another file starts over", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const dialog = await openAddFile(page);

  // 64 MB on disk: too big to hand to the browser from memory.
  const big = testInfo.outputPath(`Spring_${t}.pdf`);
  const handle = await open(big, "w");
  await handle.truncate(64 * MB);
  await handle.close();
  await fileInput(dialog).setInputFiles(big);
  await expect(
    dialog.getByText(`Spring_${t}.pdf is 64 MB. Files can be up to 50 MB.`),
  ).toBeVisible();
  await addIsOff(dialog);
  await expect(side(dialog, "Link")).toBeEnabled();
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "too-big");

  const another = dialog.getByRole("button", { name: "Choose another file" });
  const choose = async () => {
    const chooser = page.waitForEvent("filechooser");
    await click(another);
    return chooser;
  };
  await (
    await choose()
  ).setFiles({
    name: `Clip_${t}.mp4`,
    mimeType: "video/mp4",
    buffer: Buffer.alloc(1000),
  });
  await expect(
    dialog.getByText(
      "The app takes PDFs, images, and Word, Excel and PowerPoint files.",
    ),
  ).toBeVisible();
  await expect(dialog.getByText(/is 64 MB/)).toHaveCount(0);
  await addIsOff(dialog);
  await shot(page, testInfo, "wrong-kind");
  expect(await drive.uploads(t), "Google heard of neither").toEqual([]);

  await (await choose()).setFiles(pdfFile(`Flyer_${t}.pdf`, pdfOf(2000)));
  await expect(uploadDone(dialog)).toBeVisible();
  await expect(addButton(dialog)).toBeEnabled();
});

test("Confirm when an upload stops partway, Try again picks it up where it stopped, and Cancel deletes the half-made file", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const content = pdfOf(3 * MB);
  const stopped = "The upload stopped. Try again.";

  await drive.mode(`First ${t}`, "stop", MB);
  let dialog = await openAddFile(page);
  await fileInput(dialog).setInputFiles(pdfFile(`First ${t}.pdf`, content));
  await expect(dialog.getByText(stopped)).toBeVisible({ timeout: 30_000 });
  await addIsOff(dialog);
  await expect(side(dialog, "Link")).toBeEnabled();
  await checkAccessibility(page);
  await shot(page, testInfo, "upload-stopped");
  const before = await drive.uploads(`First ${t}`);
  expect(before).toHaveLength(1);
  expect(before[0]!.received).toBe(MB);

  await drive.mode(`First ${t}`, "ok");
  await click(dialog.getByRole("button", { name: "Try again" }));
  await expect(uploadDone(dialog)).toBeVisible();
  const [after, ...others] = await drive.uploads(`First ${t}`);
  expect(others, "the same upload goes on").toEqual([]);
  // The first piece sent after the stop starts where the stop left it.
  const next = after!.puts[before[0]!.puts.length]!;
  expect(next.start).toBe(MB);
  expect((await drive.file(after!.fileId!))!.sha256).toBe(sha256(content));
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added First ${t}. Members will be notified.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();

  // Another one, given up.
  await drive.mode(`Second ${t}`, "stop", MB);
  dialog = await openAddFile(page);
  await fileInput(dialog).setInputFiles(pdfFile(`Second ${t}.pdf`, content));
  await expect(dialog.getByText(stopped)).toBeVisible({ timeout: 30_000 });
  await drive.mode(`Second ${t}`, "ok");
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await drive.uploads(`Second ${t}`))[0]?.state)
    .toBe("cancelled");
  expect(await rowNamed(`Second ${t}`)).toBeNull();
});

test("Confirm an upload that gets nowhere for 15 seconds counts as stopped, and Try again finishes it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const content = pdfOf(3 * MB);
  // The page's clock, so the test can skip the wait.
  await page.clock.install();
  await drive.mode(t, "hold", MB);
  const dialog = await openAddFile(page);
  await fileInput(dialog).setInputFiles(pdfFile(`Flyer ${t}.pdf`, content));
  await expect(uploading(dialog)).toBeVisible();
  // The bytes are on their way, and Google doesn't say another word.
  await expect
    .poll(async () => (await drive.uploads(t))[0]?.puts.length)
    .toBe(1);
  const again = dialog.getByRole("button", { name: "Try again" });
  await expect(again).toHaveCount(0);
  await page.clock.fastForward(16_000);
  await expect(dialog.getByText("The upload stopped. Try again.")).toBeVisible({
    timeout: 30_000,
  });
  await addIsOff(dialog);
  await shot(page, testInfo, "upload-went-quiet");

  await drive.mode(t, "ok");
  await click(again);
  await expect(uploadDone(dialog)).toBeVisible();
  await expect(addButton(dialog)).toBeEnabled();
  const [session, ...others] = await drive.uploads(t);
  expect(others, "the same upload goes on").toEqual([]);
  expect((await drive.file(session!.fileId!))!.sha256).toBe(sha256(content));
});

test("Confirm switching to Link, Cancel or closing the dialog stops an upload, running or finished, deletes its file from Drive and adds nothing", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const notices = await notificationCount(officer.id);

  for (const state of ["running", "finished"] as const)
    for (const way of ["Link", "Cancel", "Escape"] as const)
      await test.step(`${way} with the upload ${state}`, async () => {
        const name = `${way} ${state} ${t}`;
        if (state === "running") await drive.mode(name, "hold", MB);
        const dialog = await openAddFile(page);
        await fileInput(dialog).setInputFiles(
          pdfFile(`${name}.pdf`, pdfOf(3 * MB)),
        );
        await expect(
          state === "running" ? uploading(dialog) : uploadDone(dialog),
        ).toBeVisible();

        if (way === "Link") {
          await click(side(dialog, "Link"));
          await expect(
            dialog.getByRole("textbox", { name: "Link" }),
          ).toHaveValue("");
          // Coming back, the Upload side is as new.
          await click(side(dialog, "Upload"));
          await expect(dialog.getByText(HINT)).toBeVisible();
          await expect(dialog.getByText(name)).toHaveCount(0);
          await addIsOff(dialog);
          await shot(page, testInfo, `switched-${state}`);
        } else {
          if (way === "Cancel")
            await click(
              dialog.getByRole("button", { name: "Cancel", exact: true }),
            );
          else await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
        }

        await expect
          .poll(async () => {
            const [session] = await drive.uploads(name);
            if (session?.state !== "done") return session?.state;
            return (await drive.file(session.fileId!))!.trashed
              ? "deleted"
              : "kept";
          })
          .toBe(state === "running" ? "cancelled" : "deleted");
        await drive.mode(name, "ok");
        expect(await rowNamed(name)).toBeNull();
      });
  expect(await notificationCount(officer.id), "nobody is told").toBe(notices);
});

test("Confirm when Google doesn't answer, the dialog says to try again in a minute, and Try again works once Google is back", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  await drive.mode(t, "unavailable");
  const dialog = await openAddFile(page);
  try {
    await fileInput(dialog).setInputFiles(
      pdfFile(`Flyer ${t}.pdf`, pdfOf(2000)),
    );
    await expect(
      dialog.getByText("Google didn't answer. Try again in a minute."),
    ).toBeVisible({ timeout: 30_000 });
    await addIsOff(dialog);
    await expect(
      dialog.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "google-did-not-answer");
  } finally {
    await drive.mode(t, "ok");
  }
  await click(dialog.getByRole("button", { name: "Try again" }));
  await expect(uploadDone(dialog)).toBeVisible();
  await expect(addButton(dialog)).toBeEnabled();
});

test("Confirm when Google won't share an uploaded file just yet, Try again adds that same file", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const name = `Spring formal flyer ${t}`;
  const dialog = await openAddFile(page);
  const tryAgain = dialog.getByRole("button", { name: "Try again" });
  await drive.mode(t, "sharing-too-fast");
  try {
    await fileInput(dialog).setInputFiles(pdfFile(`${name}.pdf`, pdfOf(2000)));
    await expect(uploadDone(dialog)).toBeVisible();
    await click(addButton(dialog));
    await expect(
      dialog.getByText(
        "Google is getting too many files from the app at once. Try again in a few minutes.",
      ),
    ).toBeVisible();
    await expect(tryAgain).toBeVisible();
    expect(await rowNamed(name), "nothing is added yet").toBeNull();
    await shot(page, testInfo, "sharing-too-fast");
  } finally {
    await drive.mode(t, "ok");
  }

  await click(tryAgain);
  await expect(
    page.getByText(`Added ${name}. Members will be notified.`),
  ).toBeVisible();
  await expect(rowFor(page, name)).toBeVisible();
  // The file already in Drive was used, not sent a second time.
  const sessions = await drive.uploads(t);
  expect(sessions).toHaveLength(1);
  expect((await rowNamed(name))?.driveFileId).toBe(sessions[0]!.fileId);
});

test("Confirm with no upload folder an officer is told uploads aren't set up and can attach a link instead, and once the system admin chooses the folder in Settings, uploads work", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  const t = tag();
  const email = SERVER_ACCOUNTS.files;
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);

  let dialog = await openAddFile(page);
  await fileInput(dialog).setInputFiles(pdfFile(`Flyer ${t}.pdf`, pdfOf(2000)));
  await expect(dialog.getByText(NOT_SET_UP)).toBeVisible();
  await addIsOff(dialog);
  await expect(
    dialog
      .getByRole("button", { name: "Close", exact: true })
      .filter({ hasText: "Close" })
      .first(),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "uploads-not-set-up");
  await click(side(dialog, "Link"));
  await expect(dialog.getByRole("textbox", { name: "Link" })).toBeVisible();
  await expect(dialog.getByText(NOT_SET_UP)).toHaveCount(0);

  const systemAdmin = await browser.newContext({ baseURL });
  try {
    const theirs = await systemAdmin.newPage();
    await asSystemAdmin(theirs, async () => {
      await theirs.goto(UPLOADS);
      const section = uploadsSection(theirs);
      await expect(
        section.getByText(
          "Not set up yet. Uploads to shared files are off until you choose a folder.",
        ),
      ).toBeVisible();
      await checkAccessibility(theirs);
      await shot(theirs, testInfo, "upload-folder-not-chosen");

      const folder = await drive.folder();
      await setPicker(theirs, {
        pick: {
          id: folder,
          name: "HQ shared files",
          mimeType: "application/vnd.google-apps.folder",
          url: `https://drive.google.com/drive/folders/${folder}`,
        },
      });
      await click(section.getByRole("button", { name: "Choose folder…" }));
      await expect(theirs.getByText("Saved.", { exact: true })).toBeVisible();
      await expect(section.getByText("HQ shared files")).toBeVisible();
      await expect(
        section.getByText("In the HQ shared drive", { exact: true }),
      ).toBeVisible();
      await expect(section).not.toContainText(email);
      await expect(section.getByText(/Not set up yet/)).toHaveCount(0);
      expect(await uploadFolderNow()).toBe(folder);
      const asked = (await pickerLog(theirs)).tokenRequests.at(-1)!;
      expect(asked.account, "Google opens as HQ's files account").toBe(email);
      expect(asked.scope).toContain(
        "https://www.googleapis.com/auth/drive.file",
      );
      expect(asked.scope).not.toMatch(/auth\/drive(\s|$)/);
      await checkAccessibility(theirs);
      await shot(theirs, testInfo, "upload-folder-chosen");
    });
  } finally {
    await systemAdmin.close();
  }

  dialog = await openAddFile(page);
  await fileInput(dialog).setInputFiles(pdfFile(`Flyer ${t}.pdf`, pdfOf(2000)));
  await expect(uploadDone(dialog)).toBeVisible();
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added Flyer ${t}. Members will be notified.`),
  ).toBeVisible();
});

test("Confirm an officer's upload, once Google ended the files account's access, says the app can't upload files right now and offers a link instead", async ({
  context,
  page,
}) => {
  const t = tag();
  await setUpUploads();
  await breakFiles(new Date());
  const officer = await makeOfficer(`Filer${t}`);
  await signIn(context, officer.email);
  const dialog = await openAddFile(page);
  await fileInput(dialog).setInputFiles(pdfFile(`Flyer ${t}.pdf`, pdfOf(2000)));
  await expect(
    dialog.getByText(
      "The app can't upload files right now. Ask the system admin to fix it. The System page tells them how. You can attach a link instead.",
    ),
  ).toBeVisible();
  await addIsOff(dialog);
  expect(await drive.uploads(t), "Google heard nothing").toEqual([]);
});

test("Confirm the system admin's upload settings say when HQ's files account isn't working, offer no Choose folder… button then, and keep the folder already chosen", async ({
  page,
}, testInfo) => {
  const { email, folder } = await setUpUploads();
  const notWorking =
    "HQ's files account isn't working, so uploads to shared files are off. The System page tells you how to fix it.";
  await asSystemAdmin(page, async () => {
    const section = uploadsSection(page);
    const choose = section.getByRole("button", { name: "Choose folder…" });
    await page.goto(UPLOADS);
    await expect(choose).toBeVisible();

    await breakFiles(new Date());
    await page.goto(UPLOADS);
    await expect(section.getByText(notWorking)).toBeVisible();
    await expect(choose).toHaveCount(0);
    await shot(page, testInfo, "files-account-not-working");

    expect(await uploadFolderNow()).toBe(folder);
    await restoreFiles();
    await page.goto(UPLOADS);
    await expect(
      section.getByText("In the HQ shared drive", { exact: true }),
    ).toBeVisible();
    await expect(section).not.toContainText(email);
    await expect(choose).toBeVisible();
  });
});

test("Confirm Upload a new version… on an uploaded file replaces its content, keeps its link, changes its last-updated date and notifies nobody, and a linked file has no such choice", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { folder } = await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const name = `Spring formal flyer ${t}`;
  const file = await seedUploaded({ name, addedBy: officer.id, folder });
  const linked = await seedFile({ name: `Doc ${t}`, addedBy: officer.id });
  const notices = await notificationCount(officer.id);
  const before = (await rowNamed(name))!;

  await page.goto("/files/manage");
  // Dated long ago, so it is found by searching, not on the first page.
  await searchBox(page).fill(t);
  const more = (of: string) =>
    entries(page, of).getByRole("button", {
      name: `More for ${of}`,
      exact: true,
    });
  const item = page.getByRole("menuitem", { name: "Upload a new version…" });
  await click(more(linked.name));
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(item).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);

  await click(more(name));
  await expect(page.getByRole("menuitem").first()).toHaveText(
    "Upload a new version…",
  );
  await shot(page, testInfo, "new-version-menu");
  const chooser = page.waitForEvent("filechooser");
  await click(item);
  await drive.mode(file.driveId, "hold", MB);
  const content = pdfOf(2.4 * MB, "Second version");
  const dialog = page.getByRole("dialog", { name: `New version of ${name}` });
  const update = dialog.getByRole("button", { name: "Update file" });
  try {
    await (await chooser).setFiles(pdfFile(`v2 ${t}.pdf`, content));
    await expect(uploading(dialog)).toBeVisible();
    await expect(dialog.getByText("PDF · 2.4 MB")).toBeVisible();
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await expect(update).toBeDisabled();
    await checkAccessibility(page);
    await shot(page, testInfo, "new-version-uploading");
  } finally {
    await drive.mode(file.driveId, "ok");
  }
  await expect(update).toBeEnabled();
  await click(update);
  await expect(
    page.getByText("Updated. The link stays the same."),
  ).toBeVisible();
  await expect(dialog).toBeHidden();

  const inDrive = (await drive.file(file.driveId))!;
  expect(inDrive.sha256).toBe(sha256(content));
  await expect(entries(page, name)).toContainText(
    dayWord(inDrive.modifiedTime),
  );
  await shot(page, testInfo, "new-version-in-the-list");
  const after = (await rowNamed(name))!;
  expect(after).toMatchObject({
    id: before.id,
    url: before.url,
    slug: before.slug,
    driveFileId: before.driveFileId,
  });
  expect(await notificationCount(officer.id)).toBe(notices);
});

test("Confirm Cancel after a new version has finished uploading, but before Update file, leaves the file in Drive as it was", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { folder } = await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const name = `Spring formal flyer ${t}`;
  const file = await seedUploaded({ name, addedBy: officer.id, folder });
  const inDrive = async () => {
    const { sha256, modifiedTime, trashed } = (await drive.file(file.driveId))!;
    return { sha256, modifiedTime, trashed };
  };
  const before = await inDrive();
  const row = await rowNamed(name);

  await page.goto("/files/manage");
  // Dated long ago, so it is found by searching, not on the first page.
  await searchBox(page).fill(t);
  await click(
    entries(page, name).getByRole("button", {
      name: `More for ${name}`,
      exact: true,
    }),
  );
  const chooser = page.waitForEvent("filechooser");
  await click(page.getByRole("menuitem", { name: "Upload a new version…" }));
  await (
    await chooser
  ).setFiles(pdfFile(`v2 ${t}.pdf`, pdfOf(2.4 * MB, "Second version")));
  const dialog = page.getByRole("dialog", { name: `New version of ${name}` });
  await expect(
    dialog.getByRole("button", { name: "Update file" }),
  ).toBeEnabled();
  expect(await inDrive(), "nothing changes before Update file").toEqual(before);
  await shot(page, testInfo, "new-version-before-cancel");
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expect(dialog).toBeHidden();
  // The upload is over, so nothing can finish it later.
  await expect
    .poll(async () =>
      (await drive.uploads(file.driveId)).map((session) => session.state),
    )
    .toEqual(["cancelled"]);
  expect(await inDrive()).toEqual(before);
  expect(await rowNamed(name)).toEqual(row);
});

test("Confirm removing an uploaded file says it stays in the chapter's Drive, and it does", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { folder } = await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const name = `Spring formal flyer ${t}`;
  const file = await seedUploaded({ name, addedBy: officer.id, folder });
  await page.goto("/files/manage");
  // Dated long ago, so it is found by searching, not on the first page.
  await searchBox(page).fill(t);
  await click(
    entries(page, name).getByRole("button", {
      name: `More for ${name}`,
      exact: true,
    }),
  );
  await click(page.getByRole("menuitem", { name: "Remove…", exact: true }));
  const confirm = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: `Remove ${name}?` });
  await expect(confirm).toContainText(
    "Members won't see it in APO App anymore. It stays in the chapter's Drive, where anyone with its link can still open it. Nobody is notified.",
  );
  await shot(page, testInfo, "remove-uploaded-file");
  await click(confirm.getByRole("button", { name: "Remove file" }));
  await expect(page.getByText("Removed from the list.")).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(entries(page, name)).toHaveCount(0);
  expect(await rowNamed(name)).toBeNull();
  expect(await drive.file(file.driveId)).toMatchObject({
    trashed: false,
    anyone: true,
    parents: [folder],
  });
  expect(await driveWrites(file.driveId)).toEqual([]);
});

/**
 * Names an uploaded file in Add file, is signed out pressing "Add file", and
 * signs in again in the same tab, so what the tab kept is still there.
 */
async function signedOutNamingUpload(context: BrowserContext, page: Page) {
  const t = tag();
  await setUpUploads();
  const officer = await makeOfficer(`Uploader${t}`);
  await signIn(context, officer.email);
  const file = pdfFile(`Agenda ${t}.pdf`, pdfOf(2000));
  const typed = `Kept agenda ${t}`;
  const choose = async (
    dialog: Awaited<ReturnType<typeof openAddFile>>,
    chosen = file,
  ) => {
    await fileInput(dialog).setInputFiles(chosen);
    await expect(uploadDone(dialog)).toBeVisible();
    return dialog.getByRole("textbox", { name: "Name in APO App" });
  };

  const first = await openAddFile(page);
  await (await choose(first)).fill(typed);
  await context.clearCookies();
  await click(addButton(first));
  const signedOut = page
    .getByRole("dialog", { name: "You're signed out" })
    .or(page.getByRole("alertdialog", { name: "You're signed out" }));
  await click(signedOut.getByRole("button", { name: "Sign in", exact: true }));
  // Sign-in, which remembers the page to come back to. Once it shows, the
  // redirect that clears the old cookie is over, and can't clear the new one.
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/" && url.searchParams.get("next") === "/files/manage",
  );
  await signIn(context, officer.email);
  return { t, typed, choose };
}

test("Confirm the name typed for an upload comes back when the file is chosen again after signing in again, is still there after a reload, and goes once the file is added", async ({
  context,
  page,
}, testInfo) => {
  const { typed, choose } = await signedOutNamingUpload(context, page);
  const kept = () =>
    page.evaluate(() => Object.values(sessionStorage).join("\n"));

  // The file itself can't be kept, so it's chosen again; the typed name can.
  const again = await openAddFile(page);
  await expect(await choose(again)).toHaveValue(typed);
  await shot(page, testInfo, "upload-name-restored");

  // The upload started, but nothing is added yet, so the copy is still needed.
  await page.reload();
  const last = await openAddFile(page);
  await expect(await choose(last)).toHaveValue(typed);

  await click(addButton(last));
  await expect(
    page.getByText(`Added ${typed}. Members will be notified.`),
  ).toBeVisible();
  await expect.poll(kept).not.toContain(typed);
});

test("Confirm a file with a different name, chosen after signing in again, shows its own name, not the one typed for the other file", async ({
  context,
  page,
}) => {
  const { t, typed, choose } = await signedOutNamingUpload(context, page);
  const dialog = await openAddFile(page);
  const name = await choose(
    dialog,
    pdfFile(`Minutes ${t}.pdf`, pdfOf(2000, "Minutes")),
  );
  await expect(name).toHaveValue(`Minutes ${t}`);
  // What's added is what the dialog still holds by then.
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added Minutes ${t}. Members will be notified.`),
  ).toBeVisible();
  await expect(page.getByText(typed)).toHaveCount(0);
});
