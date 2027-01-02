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
//   radio group, so a side is a radio named "Upload" or "Link"; it opens on Upload;
// - the link field is the textbox named "Link", the title field the textbox named
//   "Name in APO App", and the dialog's buttons "Add file", "Cancel" and, for a Drive file
//   anyone can't open yet, "Turn on link sharing" in place of "Add file";
// - a check row is plain text in the dialog, and "Show it" is a link or a button;
// - the list shows each file as a listitem (phones and tablets) or a table row
//   (desktop) in List view, and as a listitem at every width in Large icons view
//   (a tile). Opening it is one link or button inside, named like the design says:
//   "Rush week schedule, Google Doc, opens a preview" (a Drive file's kind word, or
//   "Web page", "PDF", "Image", "File"). A file that no longer opens has no such
//   link or button;
// - the list's controls: the search field "Search files"; the "Sort" button (an icon
//   button on phones) opening choices named "Name", "Date added" and "Last updated"
//   (radio items: option, menuitemradio or menuitem); the view switch is a radio
//   group with radios named "List" and "Large icons"; on desktop three buttons
//   "Kind", "Added by" and "Status" open a list of choices, and on phones the
//   "Filter" button opens a dialog named "Filter files" holding the selects "Kind"
//   and "Added by" (comboboxes whose choices are options), the checkbox "Only files
//   that no longer open", "Clear all" and a button "Show N files". A filter that is on
//   shows as a chip, a button named "Remove filter: Kind PDFs", followed by "Clear
//   filters". The desktop table's sortable headers are column headers whose button
//   carries aria-sort on the header cell;
// - the preview is a dialog holding the file's name, with buttons "Previous", "Next"
//   and "Close", the open button ("Open in Google Drive" for Drive files, "Open link"
//   for the rest: a link or a button), and, only on Manage shared files, the row's
//   "..." menu as a button named "More for <name>". On desktop the header says
//   "2 of 8". Google's viewer is the dialog's only <iframe>, at the address Google
//   documents for embedding: .../preview for Drive files and Docs, Sheets and
//   Slides, and docs.google.com/viewer?url=<address>&embedded=true for a PDF kept
//   somewhere else (fake-google-server.ts serves both);
// - the "..." menu on Manage shared files holds menu items named "Rename..." and
//   "Remove..." (the character after the word is "…"), and for a file that no
//   longer opens begins with "Open in Google Drive" or "Open link".
import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page, TestInfo } from "@playwright/test";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  notifications,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  scheduledJob,
  sharedFileFolders,
  sharedFileStars,
  sharedFiles,
} from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { LINK_PORT, googleURL, r2URL } from "../support/ports";
import { checkAccessibility, expect } from "../support/test";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";
import { holdChapterSettings } from "./chapter-settings-helpers";
import { click, control, isPhone } from "./shell-helpers";
import {
  answers,
  closeAgain,
  heightOf,
  openWithoutScripts,
} from "./first-drawing-helpers";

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
  /** Google's thumbnail of it: "ok" (a picture), "none" (it has none) or "fails" (Google answers 500). */
  thumbnail?: "ok" | "none" | "fails";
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
  return (await response.json()) as {
    anyone: boolean;
    name: string;
    trashed: boolean;
    modifiedTime: string;
  } | null;
}

/** Every change HQ asked Drive to make to the file. A rename or removal in HQ makes none. */
export async function driveWrites(id: string) {
  const response = await fetch(`${googleURL}/__fake/drive-writes?id=${id}`);
  return (await response.json()) as { method: string; path: string }[];
}

/** How many times HQ asked Google for the file's thumbnail. */
export async function thumbnailRequests(id: string) {
  const response = await fetch(
    `${googleURL}/__fake/thumbnail-requests?id=${id}`,
  );
  return ((await response.json()) as { count: number }).count;
}

/**
 * Makes Google's viewer (key: a Drive file's id, or part of a PDF's address) or
 * its thumbnail (key: a Drive file's id) wait, however long, until `release`.
 */
export async function hold(kind: "viewer" | "thumbnail", key: string) {
  await fetch(`${googleURL}/__fake/hold`, {
    method: "POST",
    body: JSON.stringify({ kind, key }),
  });
}

/** Lets the requests `hold` is keeping waiting go on. */
export async function release(kind: "viewer" | "thumbnail", key: string) {
  await fetch(`${googleURL}/__fake/release`, {
    method: "POST",
    body: JSON.stringify({ kind, key }),
  });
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

/**
 * Opens the Add file dialog from Manage shared files, or from a folder's page
 * there, and shows its Link side.
 */
export async function openAddLink(page: Page, path = "/files/manage") {
  await page.goto(path);
  await click(page.getByRole("button", { name: "Add file", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Add file" });
  await expect(dialog).toBeVisible();
  await click(dialog.getByRole("radio", { name: "Link", exact: true }));
  await expect(dialog.getByRole("textbox", { name: "Link" })).toBeVisible();
  return dialog;
}

/** Types a link and leaves the field, which is what checks it. */
export async function enterLink(dialog: Locator, link: string) {
  const field = dialog.getByRole("textbox", { name: "Link" });
  await field.fill(link);
  await field.blur();
}

/** The check passed: the file's row, "Anyone can open it" and a filled "Name in APO App", with Add file on. */
export async function expectPassed(dialog: Locator, title: string | RegExp) {
  await expect(dialog.getByText("Anyone can open it")).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "Name in APO App" }),
  ).toHaveValue(title);
  await expect(addButton(dialog)).toBeEnabled();
}

/** The check did not pass: Add file waits and there is no name field. */
export async function expectNotPassed(dialog: Locator) {
  await addIsOff(dialog);
  await expect(
    dialog.getByRole("textbox", { name: "Name in APO App" }),
  ).toHaveCount(0);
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

// ---- files put straight into the list ---------------------------------------------
// Tests that are not about adding a file put rows in the table directly, so each one
// takes a few milliseconds and controls the dates. A Drive file also gets its fake
// Drive file (thumbnail and viewer included); a link on another site is only listed
// unless the test opens it, so those use hosts the fake web serves (news.test,
// files.test) when they will be opened and any name when they will not.

export type Kind =
  "doc" | "sheet" | "slides" | "pdf" | "image" | "page" | "file";

/** What a file's name becomes in its address: lower case, each run of other characters one "-". */
export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const MIME: Record<Kind, string> = {
  doc: "application/vnd.google-apps.document",
  sheet: "application/vnd.google-apps.spreadsheet",
  slides: "application/vnd.google-apps.presentation",
  pdf: "application/pdf",
  image: "image/png",
  page: "text/html",
  file: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const DRIVE_PATH: Partial<Record<Kind, string>> = {
  doc: "document",
  sheet: "spreadsheets",
  slides: "presentation",
};

export type SeedFile = {
  /** Its name in the app. */
  name: string;
  /** The id of the member who added it. */
  addedBy: string;
  kind?: Kind;
  /** What the file called itself, shown as "Name in Drive"; its name by default. */
  title?: string;
  addedAt?: Date;
  /** Its date in Drive ("Updated Mar 10"). A link on another site has none. */
  modifiedAt?: Date;
  /** The daily check found it no longer opens. */
  unavailable?: boolean;
  /** Where it is, and the site HQ prints, for a link that won't be opened. */
  url?: string;
  site?: string;
  /** A file in the fake Drive, with these settings (true: the defaults). Docs, sheets and slides always are. */
  drive?: Partial<DriveFileSettings> | true;
  /** The id of the folder it sits in; left out, the top level. */
  folderId?: string;
};

export type Seeded = {
  id: string;
  name: string;
  title: string;
  slug: string;
  url: string;
  site: string;
  /** The file's id in the fake Drive. */
  driveId: string | null;
};

/** Files this worker dated ahead and hasn't taken out yet. */
const datedAhead = new Set<string>();

/**
 * Takes out every file seeded with a date ahead of now, and its stars with it.
 * Each spec that seeds one runs this after every test, passed or failed: left
 * behind, they fill the list's first page ahead of the files later tests add.
 */
export async function removeDatedAhead() {
  if (!datedAhead.size) return;
  await getDb()
    .delete(sharedFiles)
    .where(inArray(sharedFiles.id, [...datedAhead]));
  datedAhead.clear();
}

/**
 * An `addedAt` for a test that reads the list without searching it: dated ahead,
 * so the file stays on the first page however many others are added meanwhile.
 * The spec takes it out again with `removeDatedAhead`.
 */
export const aheadOfTheRest = () => new Date(Date.now() + 86_400_000);

export async function seedFile(f: SeedFile): Promise<Seeded> {
  const kind = f.kind ?? "doc";
  const title = f.title ?? f.name;
  const slug = slugOf(f.name);
  const mark = tag();
  let url = f.url;
  let site = f.site;
  let driveId: string | null = null;
  if (f.drive || DRIVE_PATH[kind]) {
    const settings = typeof f.drive === "object" ? f.drive : {};
    const made = await driveFile({
      name: title,
      mimeType: MIME[kind],
      ...(f.modifiedAt ? { modifiedTime: f.modifiedAt.toISOString() } : {}),
      ...settings,
    });
    driveId = made.id;
    const inDocs = DRIVE_PATH[kind];
    url ??= inDocs
      ? `https://docs.google.com/${inDocs}/d/${made.id}/edit`
      : made.link;
    site ??= inDocs ? "docs.google.com" : "drive.google.com";
  }
  const elsewhere: Record<Kind, string> = {
    page: `http://news.test/article?t=${mark}`,
    pdf: `http://files.test/${slug}.pdf?t=${mark}`,
    image: `http://files.test/${slug}.png?t=${mark}`,
    file: `http://files.test/${slug}.docx?t=${mark}`,
    doc: "",
    sheet: "",
    slides: "",
  };
  url ??= elsewhere[kind];
  site ??= new URL(url).hostname.replace(/^www\./, "");
  const [row] = await getDb()
    .insert(sharedFiles)
    .values({
      key: driveId ? `drive:${driveId}` : url,
      url,
      name: f.name,
      title,
      kind,
      site,
      driveFileId: driveId,
      addedByMemberId: f.addedBy,
      folderId: f.folderId ?? null,
      ...(f.addedAt ? { addedAt: f.addedAt } : {}),
      fileModifiedAt: driveId ? (f.modifiedAt ?? null) : null,
      unavailableAt: f.unavailable ? new Date() : null,
      slug,
    })
    .returning({ id: sharedFiles.id });
  if (f.addedAt && f.addedAt.getTime() > Date.now()) datedAhead.add(row!.id);
  return { id: row!.id, name: f.name, title, slug, url, site, driveId };
}

/**
 * `count` Word files kept elsewhere (so nothing draws a picture for them), named
 * "<label>000 <tag>", "<label>001 <tag>" and so on, added a minute apart with 000
 * the newest, in one statement.
 */
export async function seedMany(
  count: number,
  addedBy: string,
  label: string,
  mark: string,
) {
  const now = Date.now();
  const names = Array.from(
    { length: count },
    (_, i) => `${label}${String(i).padStart(3, "0")} ${mark}`,
  );
  await getDb()
    .insert(sharedFiles)
    .values(
      names.map((name, i) => ({
        key: `http://files.test/${slugOf(name)}.docx?t=${mark}`,
        url: `http://files.test/${slugOf(name)}.docx?t=${mark}`,
        name,
        title: name,
        kind: "file",
        site: "files.test",
        addedByMemberId: addedBy,
        addedAt: new Date(now - i * 60_000),
        slug: slugOf(name),
      })),
    );
  return names;
}

// ---- folders ---------------------------------------------------------------------
// Specs share one database, so every folder a test makes carries its tag.

export type SeededFolder = { id: string; name: string; slug: string };

/** A folder put straight into the table, at the top level or inside another. */
export async function seedFolder(f: {
  name: string;
  createdBy: string;
  parentId?: string;
  createdAt?: Date;
}): Promise<SeededFolder> {
  const slug = slugOf(f.name);
  const [row] = await getDb()
    .insert(sharedFileFolders)
    .values({
      name: f.name,
      slug,
      parentId: f.parentId ?? null,
      createdByMemberId: f.createdBy,
      ...(f.createdAt ? { createdAt: f.createdAt } : {}),
    })
    .returning({ id: sharedFileFolders.id });
  return { id: row!.id, name: f.name, slug };
}

/** The folder with this name as the table holds it now, or null. */
export async function folderNamed(name: string) {
  const [row] = await getDb()
    .select({
      id: sharedFileFolders.id,
      slug: sharedFileFolders.slug,
      parentId: sharedFileFolders.parentId,
    })
    .from(sharedFileFolders)
    .where(eq(sharedFileFolders.name, name));
  return row ?? null;
}

/** The folder the file is in now (null: the top level). */
export async function folderOfFile(id: string) {
  const [row] = await getDb()
    .select({ folderId: sharedFiles.folderId })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, id));
  return row?.folderId ?? null;
}

/** The slug a file has in the table now. */
export async function slugOfFile(id: string) {
  const [row] = await getDb()
    .select({ slug: sharedFiles.slug })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, id));
  return row?.slug ?? null;
}

/** The name the table holds for the file now, or null when it is gone. */
export async function nameOfFile(id: string) {
  const [row] = await getDb()
    .select({ name: sharedFiles.name })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, id));
  return row?.name ?? null;
}

/** Whether the file is still in the table. */
export async function stillListed(id: string) {
  const rows = await getDb()
    .select({ id: sharedFiles.id })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, id));
  return rows.length > 0;
}

/** How many notifications the member has. */
export async function notificationCount(memberId: string) {
  const { rows } = await getDb().$client.query(
    "select count(*)::int as n from notifications where member_id = $1",
    [memberId],
  );
  return (rows[0] as { n: number }).n;
}

/**
 * How many notifications, to anyone, name or link to something carrying `mark`.
 * For "nobody is told" in a spec that runs beside others: every file anyone adds
 * notifies every member, so a member's own count rises on its own.
 */
export async function notificationsNaming(mark: string) {
  const { rows } = await getDb().$client.query(
    "select count(*)::int as n from notifications where strpos(lower(parts::text || coalesce(href, '')), lower($1)) > 0",
    [mark],
  );
  return (rows[0] as { n: number }).n;
}

/** The member's name as the list prints it ("Added by Pat Adder1a2b3c4d"). */
export const addedByWords = (member: { lastName: string }) =>
  new RegExp(`Added by .*${escapeRegExp(member.lastName)}`);

// ---- finding things on the list --------------------------------------------------

export type View = "list" | "icons";

/** The search field "Search files". */
export const searchBox = (page: Page) =>
  page
    .getByRole("searchbox", { name: /Search files/ })
    .or(page.getByRole("textbox", { name: /Search files/ }))
    .or(page.getByRole("combobox", { name: /Search files/ }));

/** What one file is in the list: a table row in List view on desktop, a listitem otherwise. */
export const entries = (
  page: Page,
  text: string | RegExp,
  view: View = "list",
) =>
  MAIN(page)
    .getByRole(view === "icons" || isPhone(page) ? "listitem" : "row")
    .filter({ hasText: text });

/** The one thing in a file's row or tile that opens its preview. */
export const opener = (page: Page, name: string) => {
  const label = new RegExp(`${escapeRegExp(name)}.*opens a preview`);
  return MAIN(page)
    .getByRole("link", { name: label })
    .or(MAIN(page).getByRole("button", { name: label }))
    .first();
};

/**
 * The first word of each name on the page that carries `mark`, in the order shown.
 * Tests name files "<Word> <mark>", so this reads the order of their own files only.
 */
export async function order(page: Page, mark: string, view: View = "list") {
  const texts = await entries(page, mark, view).allInnerTexts();
  return texts.map(
    (text) => new RegExp(`(\\w+) ${escapeRegExp(mark)}`).exec(text)?.[1] ?? "?",
  );
}

export const viewChoice = (page: Page, view: View) =>
  page.getByRole("radio", {
    name: view === "icons" ? "Large icons" : "List",
    exact: true,
  });

/** Switches the view and waits for the switch to say so. */
export async function showView(page: Page, view: View) {
  const target = viewChoice(page, view);
  // A click before React attaches its handler does nothing, so wait for that.
  await expect(target).toBeVisible();
  await expect
    .poll(() =>
      target.evaluate((el) =>
        Object.keys(el).some((key) => key.startsWith("__reactProps$")),
      ),
    )
    .toBe(true);
  await click(target);
  // The choice is kept on the server before the page shows it, which can be slow.
  await expect(target).toBeChecked({ timeout: 20_000 });
}

/** One choice in whatever list just opened: a select's option or a menu's radio item. */
export const choice = (page: Page, name: string | RegExp) => {
  const exact = typeof name === "string";
  return page
    .getByRole("option", { name, exact })
    .or(page.getByRole("menuitemradio", { name, exact }))
    .or(page.getByRole("menuitem", { name, exact }))
    .or(page.getByRole("radio", { name, exact }));
};

export const sortButton = (page: Page) =>
  page.getByRole("button", { name: /^Sort/ });

/** Opens the Sort menu and chooses; choosing the sort that is on again reverses it. */
export async function sortBy(
  page: Page,
  option: "Name" | "Date added" | "Last updated",
) {
  await click(sortButton(page));
  await click(choice(page, option));
}

export type FilterField = "Kind" | "Added by" | "Status";

/** Phones: the Filter dialog, opened if it isn't. */
async function filterSheet(page: Page) {
  const sheet = page.getByRole("dialog", { name: "Filter files" });
  if (!(await sheet.isVisible())) {
    await click(MAIN(page).getByRole("button", { name: /^Filter/ }));
    await expect(sheet).toBeVisible();
  }
  return sheet;
}

/** Phones: the green "Show N files" button closes the dialog and keeps what was chosen. */
export async function closeFilters(page: Page) {
  const sheet = page.getByRole("dialog", { name: "Filter files" });
  await click(sheet.getByRole("button", { name: /^Show \d+ files?$/ }));
  await expect(sheet).toBeHidden();
}

/** A filter's control: the select in the phones' dialog, the dropdown button on desktop. */
async function filterControl(page: Page, field: FilterField) {
  if (isPhone(page)) {
    const sheet = await filterSheet(page);
    return sheet.getByRole("combobox", { name: field });
  }
  const name = new RegExp(`^${escapeRegExp(field)}\\b`);
  return MAIN(page)
    .getByRole("button", { name })
    .or(MAIN(page).getByRole("combobox", { name }));
}

/** The names of what a filter offers, in order. Leaves the filter closed. */
export async function filterChoices(page: Page, field: FilterField) {
  const control = await filterControl(page, field);
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    return (await control.locator("option").allInnerTexts()).map((o) =>
      o.trim(),
    );
  }
  await click(control);
  const list = page
    .getByRole("listbox")
    .or(page.getByRole("menu"))
    .filter({ visible: true })
    .last();
  await expect(list).toBeVisible();
  const names = (
    await list
      .getByRole("option")
      .or(list.getByRole("menuitemradio"))
      .or(list.getByRole("menuitem"))
      .or(list.getByRole("radio"))
      .allInnerTexts()
  ).map((o) => o.trim());
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  if (isPhone(page)) await closeFilters(page);
  return names;
}

/** Chooses one of a filter's choices, closing the phones' dialog after. */
export async function chooseFilter(
  page: Page,
  field: FilterField,
  option: string | RegExp,
) {
  const control = await filterControl(page, field);
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    const labels = (await control.locator("option").allInnerTexts()).map((o) =>
      o.trim(),
    );
    const label = labels.find((o) =>
      typeof option === "string" ? o === option : option.test(o),
    );
    expect(label, `${field} offers ${String(option)}: ${labels}`).toBeDefined();
    await control.selectOption({ label });
  } else {
    await click(control);
    await click(choice(page, option));
  }
  if (isPhone(page)) await closeFilters(page);
}

/** Phones: the dialog's checkbox "Only files that no longer open". */
export async function onlyUnavailable(page: Page, on: boolean) {
  const sheet = await filterSheet(page);
  await sheet
    .getByRole("checkbox", { name: "Only files that no longer open" })
    .setChecked(on);
  await closeFilters(page);
}

/** The chip a filter that is on leaves under the search row. */
export const chip = (page: Page, field: FilterField, value: string) =>
  MAIN(page).getByRole("button", {
    name: new RegExp(
      `^Remove filter: ${escapeRegExp(field)}\\s+${escapeRegExp(value)}$`,
    ),
  });

/** The chip of a filter that is on, whatever its value. */
export const anyChip = (page: Page, field: FilterField) =>
  MAIN(page).getByRole("button", {
    name: new RegExp(`^Remove filter: ${escapeRegExp(field)}\\b`),
  });

/** The "Clear filters" link after the chips, or the empty state's button. */
export const clearFilters = (page: Page) =>
  control(MAIN(page), "Clear filters").first();

// ---- the preview ----------------------------------------------------------------

/**
 * The preview dialog: the one dialog with a Previous button. It stays the same
 * dialog when Previous, Next, an arrow key or a swipe changes the file, so it is
 * found by that and not by the file's name, which changes with it.
 */
export const previewOf = (page: Page) =>
  page.getByRole("dialog").filter({
    has: page.getByRole("button", { name: "Previous", exact: true }),
  });

/** Which file the address names (`?file=`), or null. */
export const fileInAddress = (page: Page) =>
  new URL(page.url()).searchParams.get("file");

/** A page for a new tab that opens a Google address, which the browser can't reach in tests. */
export async function stubGoogleTabs(context: BrowserContext) {
  await context.route(/^https:\/\/(drive|docs)\.google\.com\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><head><title>Google</title></head><body><main>Google</main></body></html>`,
    }),
  );
}

/**
 * A tab that a click opened, which has the page it came from as its opener. The
 * accessibility check opens a scratch page in the same context on every page load
 * and closes it again; that page has no opener, so it never counts as a new tab.
 */
export const openedByAClick = async (tab: Page) =>
  (await tab.opener()) !== null;

/** Whether focus is on the row or tile, or something inside it. */
export const hasFocusWithin = (item: Locator) =>
  item.evaluate((el) => el.matches(":focus-within"));

// ---- pictures --------------------------------------------------------------------

/** The kind's icon (a Lucide icon, such as "file-text") inside a row or tile. */
export const kindIcon = (item: Locator, icon: string) =>
  item.locator(`svg.lucide-${icon}`).first();

/**
 * A row's or tile's picture is there: loaded, from HQ itself, decoration (empty alt),
 * filling its square (40px) or its 4:3 preview area, cropped from the top centre.
 */
export async function expectPicture(
  page: Page,
  item: Locator,
  shape: "square" | "tile",
) {
  const img = item.locator("img").first();
  await expect
    .poll(() =>
      img.evaluate(
        (el: HTMLImageElement) => el.complete && el.naturalWidth > 0,
      ),
    )
    .toBe(true);
  const facts = await img.evaluate((el: HTMLImageElement) => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      alt: el.getAttribute("alt"),
      fit: style.objectFit,
      position: style.objectPosition,
      width: box.width,
      height: box.height,
      src: el.currentSrc || el.src,
    };
  });
  expect(facts.alt, "a picture in the list is decoration").toBe("");
  expect(
    new URL(facts.src, page.url()).origin,
    "the picture comes from HQ, never from another site",
  ).toBe(new URL(page.url()).origin);
  expect(facts.fit, "cropped to fill").toBe("cover");
  expect(facts.position, "cropped from its top centre").toMatch(
    /^50% 0(%|px)$/,
  );
  if (shape === "square") {
    expect(facts.width).toBeGreaterThanOrEqual(38);
    expect(facts.width).toBeLessThanOrEqual(42);
    expect(facts.height).toBeGreaterThanOrEqual(38);
    expect(facts.height).toBeLessThanOrEqual(42);
  } else {
    expect(facts.width / facts.height).toBeCloseTo(4 / 3, 1);
  }
}

/** No picture in the row or tile is a broken one that shows. */
export async function expectNoBrokenPicture(item: Locator) {
  const broken = await item.locator("img").evaluateAll(
    (imgs) =>
      imgs.filter((el) => {
        const img = el as HTMLImageElement;
        return (
          img.complete &&
          img.naturalWidth === 0 &&
          img.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
        );
      }).length,
  );
  expect(broken, "a broken picture shows").toBe(0);
}

// ---- work the app queues ----------------------------------------------------------

/**
 * Runs the queued background work the way QStash would, here in the test, with the
 * handlers pointed at the fake web and the fake R2 (the app server's own settings),
 * until `done` says what the test is waiting for has happened.
 */
export async function runQueuedWorkUntil(done: () => Promise<boolean>) {
  Object.assign(process.env, {
    APP_TEST_PAGES: "1",
    LINK_TEST_ADDRESS: `127.0.0.1:${LINK_PORT}`,
    R2_TEST_URL: r2URL,
    R2_ACCOUNT_ID: "e2e-account",
    R2_BUCKET: "hq-e2e-private",
    R2_ACCESS_KEY_ID: "FAKEACCESSKEY",
    R2_SECRET_ACCESS_KEY: "fake-secret-key",
  });
  const { handlers } = await import("../../server/jobs/handlers.ts");
  const { processOutbox } = await import("../../server/jobs/outbox.ts");
  await expect
    .poll(
      async () => {
        await processOutbox(getDb(), handlers);
        return done();
      },
      { timeout: 60_000, message: "the queued work finished" },
    )
    .toBe(true);
}

/** The id of the file with this name in the app. */
export async function fileIdNamed(name: string) {
  const [row] = await getDb()
    .select({ id: sharedFiles.id })
    .from(sharedFiles)
    .where(eq(sharedFiles.name, name));
  if (!row) throw new Error(`No shared file is named ${name}.`);
  return row.id;
}

/** Whether HQ has made its picture of the file's first page. */
export async function hasThumbnail(id: string) {
  const [row] = await getDb()
    .select({ thumbnail: sharedFiles.thumbnailFileId })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, id));
  return Boolean(row?.thumbnail);
}

/** Adds a link through the Add file dialog on Manage shared files and waits for the toast. */
export async function addByLink(page: Page, link: string, name: string) {
  const dialog = await openAddLink(page);
  await enterLink(dialog, link);
  await expect(dialog.getByText("Anyone can open it")).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name in APO App" }).fill(name);
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added ${name}. Members will be notified.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
}

// ---- stars -----------------------------------------------------------------------
// Expected on screen: the list's two boxes are regions named by their headings,
// "Starred" (only on /files, only with something starred) and "Files" (or "In this
// folder"), each followed by its counter. A starred item shows in both. A star
// button is named "Star <name>" whether on or off, and says which with
// aria-pressed. For a member without the permission, the star of something starred
// for everyone is an image named "Starred for everyone by <who>" that takes focus,
// which shows the same words as a tooltip.
//
// A star for everyone shows to every member, so a test that makes one goes in an
// .alone spec and takes it off after (clearStarsForEveryone).

export const starredBox = (page: Page) =>
  MAIN(page).getByRole("region", { name: /^Starred/ });

export const mainBox = (page: Page) =>
  MAIN(page).getByRole("region", { name: /^(Files|In this folder)/ });

/** A file's or folder's row (or tile) inside one of the two boxes. */
export const boxEntry = (
  box: Locator,
  text: string | RegExp,
  view: View = "list",
) =>
  box
    .getByRole(view === "icons" || isPhone(box.page()) ? "listitem" : "row")
    .filter({ hasText: text });

export const starButton = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name: `Star ${name}`, exact: true });

/**
 * Presses a star with the keyboard, then `item` in its menu for someone whose
 * star opens one.
 */
export async function pressStar(star: Locator, item?: string) {
  await star.press("Enter");
  if (!item) return;
  const choice = star.page().getByRole("menuitem", { name: item, exact: true });
  await choice.press("Enter");
}

/**
 * Focuses something to open its tooltip. A tooltip closes when the page scrolls,
 * so anything not already clear of the window's edges is scrolled into view
 * first, and the scroll's event let pass.
 */
export async function focusForTooltip(target: Locator) {
  await target.evaluate(
    (el) =>
      new Promise<void>((settled) => {
        const { top, bottom } = el.getBoundingClientRect();
        if (top < 80 || bottom > window.innerHeight - 80)
          el.scrollIntoView({ block: "center", behavior: "instant" });
        requestAnimationFrame(() => requestAnimationFrame(() => settled()));
      }),
  );
  await target.focus();
}

/**
 * Back to the top of the page: a control the test's own scrolling left under the
 * fixed top bar fails axe's target size without being a tap problem. Before a
 * reload too, which comes back where the page was and is checked at once.
 */
export const toTop = (page: Page) =>
  page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

/** `checkAccessibility` from the top of the page. Scrolling closes a tooltip. */
export async function checkAtTop(page: Page) {
  await toTop(page);
  await checkAccessibility(page);
}

/**
 * Waits for a menu to be done with: it gives focus back to the button that opened
 * it as it closes, which scrolls that button into view.
 */
export async function menuClosed(opener: Locator) {
  await expect(opener.page().getByRole("menuitem")).toHaveCount(0);
  await expect(opener).toBeFocused();
}

/**
 * Searches the list ("" clears the search) and waits for it to apply. It waits a
 * moment after typing, so until the address says so the list is still the old one.
 */
export async function searchFor(page: Page, text: string) {
  await searchBox(page).fill(text);
  await expect(page).toHaveURL(
    (url) => (url.searchParams.get("q") ?? "") === text,
  );
}

/** The toasts showing now. */
export const toasts = (page: Page) =>
  page.getByRole("region", { name: /^Notifications/ }).getByRole("listitem");

/** The ids of the files and folders the member has starred for themself. */
export async function ownStars(memberId: string) {
  const rows = await getDb()
    .select({
      fileId: sharedFileStars.fileId,
      folderId: sharedFileStars.folderId,
    })
    .from(sharedFileStars)
    .where(eq(sharedFileStars.memberId, memberId));
  return rows.map((r) => (r.fileId ?? r.folderId)!).sort();
}

/** Puts a member's own star straight into the table. */
export async function seedStar(
  memberId: string,
  item: { fileId: string } | { folderId: string },
) {
  await getDb()
    .insert(sharedFileStars)
    .values({ memberId, ...item });
}

/** Stars a file or folder for everyone, straight in the table. */
export async function seedStarForEveryone(
  byMemberId: string,
  item: { fileId: string } | { folderId: string },
) {
  const values = {
    starredForEveryoneByMemberId: byMemberId,
    starredForEveryoneAt: new Date(),
  };
  if ("fileId" in item)
    await getDb()
      .update(sharedFiles)
      .set(values)
      .where(eq(sharedFiles.id, item.fileId));
  else
    await getDb()
      .update(sharedFileFolders)
      .set(values)
      .where(eq(sharedFileFolders.id, item.folderId));
}

/** Who starred the file for everyone; null when nobody has. */
export async function starredForEveryoneBy(fileId: string) {
  const [row] = await getDb()
    .select({
      by: sharedFiles.starredForEveryoneByMemberId,
      at: sharedFiles.starredForEveryoneAt,
    })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, fileId));
  return row?.at ? row.by : null;
}

/** Takes off every star for everyone there is. Only for .alone specs. */
export async function clearStarsForEveryone() {
  const off = {
    starredForEveryoneByMemberId: null,
    starredForEveryoneAt: null,
  };
  await getDb()
    .update(sharedFiles)
    .set(off)
    .where(isNotNull(sharedFiles.starredForEveryoneAt));
  await getDb()
    .update(sharedFileFolders)
    .set(off)
    .where(isNotNull(sharedFileFolders.starredForEveryoneAt));
}

/**
 * Makes the wait after adding a file be over: the file was added half an hour ago
 * and its waiting job is due, then queued work runs until the line is there.
 */
export async function tellAboutAddedFile(name: string) {
  const db = getDb();
  await db
    .update(sharedFiles)
    .set({ addedAt: new Date(Date.now() - 30 * 60_000) })
    .where(eq(sharedFiles.name, name));
  await runQueuedWorkUntil(async () => {
    // Again on each try: the job may be saved or moved a moment late.
    await db
      .update(scheduledJob)
      .set({ runAt: new Date(Date.now() - 1000) })
      .where(
        and(eq(scheduledJob.kind, "file-added"), isNull(scheduledJob.queuedAt)),
      );
    const rows = await db
      .select({ parts: notifications.parts })
      .from(notifications)
      .where(eq(notifications.kind, "file-added"));
    return rows.some((r) => JSON.stringify(r.parts).includes(name));
  });
}

// ---- the list as it is first drawn ------------------------------------------------

/**
 * The list at `path` is drawn for the screen's width before the page's scripts
 * run (a computer's table and filter buttons, a phone's rows and Filter), and
 * running them changes neither what it says nor its height.
 */
export async function expectListDrawnAtOnce(
  context: BrowserContext,
  path: string,
) {
  const mark = tag();
  const officer = await makeOfficer(`Officer${mark}`);
  for (let i = 0; i < 6; i++)
    await seedFile({
      name: `Drawn ${i} ${mark}`,
      addedBy: officer.id,
      kind: "page",
    });
  await signIn(context, officer.email);
  const { tab, runScripts } = await openWithoutScripts(
    context,
    `${path}?q=${mark}`,
  );
  const main = MAIN(tab);
  const list = main.getByRole("region", { name: /^Files/ });
  await expect(list).toBeVisible();

  const expectLayout = async () => {
    const table = list.getByRole("table");
    const rows = list.getByRole("listitem").filter({ hasText: mark });
    const button = (name: string) =>
      main.getByRole("button", { name, exact: true });
    const desktopFilters = ["Kind", "Added by", "Status"].map(button);
    if (isPhone(tab)) {
      await expect(rows).toHaveCount(6);
      await expect(table).toHaveCount(0);
      await expect(button("Filter")).toBeVisible();
      for (const filter of desktopFilters) await expect(filter).toHaveCount(0);
    } else {
      await expect(table).toBeVisible();
      await expect(
        table.getByRole("row").filter({ hasText: mark }),
      ).toHaveCount(6);
      await expect(rows).toHaveCount(0);
      for (const filter of desktopFilters) await expect(filter).toBeVisible();
      await expect(button("Filter")).toHaveCount(0);
    }
  };

  await expectLayout();
  const drawn = { height: await heightOf(list), text: await list.innerText() };

  runScripts();
  const menu = tab.getByRole("menu");
  await answers(main.getByRole("button", { name: "Sort", exact: true }), menu);
  await closeAgain(tab, menu);

  await expectLayout();
  expect(await list.innerText()).toBe(drawn.text);
  expect(Math.abs((await heightOf(list)) - drawn.height)).toBeLessThanOrEqual(
    1,
  );
}
