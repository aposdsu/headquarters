// Helpers for the shared files specs. Not a test file. Every test makes its own
// officer (and members, positions and Drive files), so parallel tests never share
// anything. Nothing here calls Google: Drive and the file picker are the fake
// Google's (fake-google-server.ts, which describes the picker's settings) and web
// pages are the fake web's.
//
// What the tests expect on the screen (assumed where the design gives no exact
// accessible name):
// - Add file is on the page "Manage shared files" (/files/manage); the Shared files
//   page (/files) has no buttons that change anything;
// - the Add file dialog is a dialog named "Add file". Its Upload | Link switch is a
//   radio group, so a side is a radio named "Link"; until uploading exists the dialog
//   may show only the Link side, with no switch;
// - the link field is the textbox named "Link", the title field the textbox named
//   "Name in HQ", and the dialog's buttons "Add file", "Cancel" and, for a Drive file
//   anyone can't open yet, "Turn on link sharing" in place of "Add file";
// - a check row is plain text in the dialog, and "Show it" is a link or a button;
// - the list shows each file as a listitem (phones and tablets) or a table row
//   (desktop) holding its name as a link, the way the other lists do.
import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  positionHolders,
  positions,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { googleURL } from "../support/ports";
import { expect } from "../support/test";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";
import { holdChapterSettings } from "./chapter-settings-helpers";
import { click, isPhone } from "./shell-helpers";

export { THIS_TERM, makeAccountType, makeMember, tag };

/** An officer: a member with a sign-in whose only grant is "Manage shared files", this term. */
export async function makeOfficer(lastName: string) {
  const officer = await makeMember({ lastName, signIn: true });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Shared files ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-shared-files" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: officer.id });
  return officer;
}

/** Makes the member hold a position of its own, this term, with this chapter Google account. */
export async function givePositionAccount(
  memberId: string,
  name: string,
  accountEmail: string,
) {
  const db = getDb();
  const [position] = await db
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name, accountEmail })
    .returning({ id: positions.id });
  await db
    .insert(positionHolders)
    .values({ positionId: position!.id, memberId, termId: THIS_TERM });
}

// ---- the fake Drive and the fake picker -------------------------------------------

export type DriveFileSettings = {
  name: string;
  mimeType?: string;
  /** Who owns it; an address on the chapter's domain (example.org) keeps it in the chapter's Drive. */
  owner?: string;
  /** Anyone with the link can open it. */
  anyone?: boolean;
  strangerSees?: "sign-in" | "request-access";
  trashed?: boolean;
  resourceKey?: string;
  modifiedTime?: string;
  /** False: Google refuses to turn link sharing on. */
  shareable?: boolean;
};

/** A new Drive file in the fake Drive, with an id of its own (33 characters, as Drive's are). */
export async function driveFile(settings: DriveFileSettings) {
  const id = `1${randomUUID().replace(/-/g, "")}`;
  const response = await fetch(`${googleURL}/__fake/drive-file`, {
    method: "POST",
    body: JSON.stringify({ id, ...settings }),
  });
  if (!response.ok)
    throw new Error(`The fake Google answered ${response.status}.`);
  const mimeType = settings.mimeType ?? "application/pdf";
  return {
    id,
    ...settings,
    /** The address a person copies from Drive. */
    link: `https://drive.google.com/file/d/${id}/view?usp=sharing`,
    /** What Google's picker gives back for it. */
    picked: {
      id,
      name: settings.name,
      mimeType,
      url: `https://drive.google.com/file/d/${id}/view?usp=drive_web`,
      ...(settings.resourceKey ? { resourceKey: settings.resourceKey } : {}),
    },
  };
}

/** The Drive file as the fake keeps it now. */
export async function driveFileNow(id: string) {
  const response = await fetch(`${googleURL}/__fake/drive-file?id=${id}`);
  return (await response.json()) as { anyone: boolean } | null;
}

export type PickerSettings = {
  account?: string;
  pick?: {
    id: string;
    name: string;
    mimeType: string;
    url: string;
    resourceKey?: string;
  } | null;
  blocked?: boolean;
};

/** Sets what Google's picker does next, in the page open now (see fake-google-server.ts). */
export async function setPicker(page: Page, settings: PickerSettings) {
  await page.evaluate(
    (s) => localStorage.setItem("fake-google", JSON.stringify(s)),
    settings,
  );
}

/** What the fake picker's scripts recorded in this page. */
export async function pickerLog(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __fakeGoogle?: {
            tokenRequests: { hint: string; account: string; scope: string }[];
            tokens: string[];
            pickers: { title: string; token: string }[];
          };
        }
      ).__fakeGoogle ?? { tokenRequests: [], tokens: [], pickers: [] },
  );
}

// ---- the page and the dialog -------------------------------------------------------

export const MAIN = (page: Page) => page.getByRole("main");

/** The dialog's own "Add file" button (the dialog's name is not a button). */
export const addButton = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Add file", exact: true });

/** No enabled "Add file" button: it is disabled, or the footer shows another button in its place. */
export async function addIsOff(dialog: Locator) {
  await expect
    .poll(() =>
      addButton(dialog).evaluateAll(
        (buttons) =>
          buttons.filter(
            (b) =>
              !(b as HTMLButtonElement).disabled &&
              b.getAttribute("aria-disabled") !== "true",
          ).length,
      ),
    )
    .toBe(0);
}

/** Holds the chapter's Google Workspace domain at example.org for the test; call what it returns when done. */
export async function holdChapterDomain(testInfo: TestInfo) {
  const release = await holdChapterSettings(testInfo, "shared");
  await getDb().$client.query(
    "insert into chapter_settings (name, value) values ('workspaceDomain', 'example.org') on conflict (name) do nothing",
  );
  return release;
}

/** Opens the Add file dialog from Manage shared files and shows its Link side. */
export async function openAddLink(page: Page) {
  await page.goto("/files/manage");
  await click(page.getByRole("button", { name: "Add file", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Add file" });
  await expect(dialog).toBeVisible();
  const side = dialog.getByRole("radio", { name: "Link" });
  if ((await side.count()) > 0) await click(side);
  await expect(dialog.getByRole("textbox", { name: "Link" })).toBeVisible();
  return dialog;
}

/** Types a link and leaves the field, which is what checks it. */
export async function enterLink(dialog: Locator, link: string) {
  const field = dialog.getByRole("textbox", { name: "Link" });
  await field.fill(link);
  await field.blur();
}

/** The check passed: the file's row, "Anyone can open it" and a filled "Name in HQ", with Add file on. */
export async function expectPassed(dialog: Locator, title: string | RegExp) {
  await expect(dialog.getByText("Anyone can open it")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Name in HQ" })).toHaveValue(
    title,
  );
  await expect(addButton(dialog)).toBeEnabled();
}

/** The check did not pass: Add file waits and there is no name field. */
export async function expectNotPassed(dialog: Locator) {
  await addIsOff(dialog);
  await expect(dialog.getByRole("textbox", { name: "Name in HQ" })).toHaveCount(
    0,
  );
  await expect(dialog.getByText("Anyone can open it")).toHaveCount(0);
}

/** The list's row for a file, on phones and tablets (listitem) or desktop (table row). */
export const rowFor = (page: Page, name: string) =>
  MAIN(page)
    .getByRole(isPhone(page) ? "listitem" : "row")
    .filter({ hasText: name });

/** "Mar 10", the way HQ writes a day, in the chapter's time zone. */
export const dayWord = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));

/** A second browser signed in as someone else. Close it when done. */
export async function otherBrowser(context: BrowserContext, email: string) {
  const other = await context.browser()!.newContext();
  await signIn(other, email);
  return other;
}
