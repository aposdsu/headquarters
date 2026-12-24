// Helpers for the announcements specs. Every test makes its own poster, account
// type and readers, and posts only to its own account type (or to the executive
// board with a text carrying its own tag), so parallel tests never see each
// other's announcements and nothing seeded is changed.
//
// Assumed on the screens (the wording comes from the design; where it gives no
// exact accessible name the helpers say so):
// - Announcements (/announcements) is for reading, for everyone: no "New
//   announcement", no Posted or Scheduled tabs. Manage announcements
//   (/announcements/manage) is for people with "Post announcements".
// - a row is a listitem in <main> holding the poster's name, a line such as
//   "2h ago · Actives, PNMs", labels, the text and the image;
// - the form has a textbox named "Text", a file upload with a "Choose file"
//   button or "choose files" link, an "Image description" field, selects named
//   "Who it's for" and "Priority", and the green split button "Post" with its
//   chevron "More ways to post".
import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { postAnnouncement } from "../../server/actions/announcements.ts";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  grants,
  positionHolders,
  positions,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { r2URL } from "../support/ports";
import { click, isPhone } from "./shell-helpers";
import { THIS_TERM, makeMember } from "./roster-helpers";

export const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);
export const MAIN = (page: Page) => page.getByRole("main");

export type Person = Awaited<ReturnType<typeof makeMember>>;

/** A member with a sign-in whose only grant is "Post announcements". */
export async function makePoster(label = "Poster"): Promise<Person> {
  const poster = await makeMember({
    firstName: "Pat",
    lastName: `${label}${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Announcer ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "post-announcements" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: poster.id });
  return poster;
}

/** A made-up account type, with its plural name and place in the chapter's list. */
export async function makeType(name: string, sortOrder: number) {
  const [row] = await getDb()
    .insert(accountTypes)
    .values({ name, pluralName: `${name}s`, sortOrder })
    .returning({ id: accountTypes.id });
  return { id: row!.id, name, plural: `${name}s` };
}

/** An account type of its own with `count` members who can sign in, this term. */
export async function makeAudience(label: string, count = 1, sortOrder = 9000) {
  const type = await makeType(`${label}${tag()}`, sortOrder);
  const readers: Person[] = [];
  for (let i = 0; i < count; i++) {
    readers.push(
      await makeMember({
        firstName: "Rae",
        lastName: `Reader${tag()}`,
        signIn: true,
        typeId: type.id,
      }),
    );
  }
  return { type, readers };
}

/** A member of this term's executive board, with a sign-in. */
export async function makeBoardMember(): Promise<Person> {
  const m = await makeMember({
    firstName: "Bo",
    lastName: `Board${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [position] = await db
    .insert(positions)
    .values({ groupId: seedGroups.executiveBoard.id, name: `Aide ${tag()}` })
    .returning({ id: positions.id });
  await db
    .insert(positionHolders)
    .values({ positionId: position!.id, memberId: m.id, termId: THIS_TERM });
  return m;
}

/** Counts of members per account type this term, as the form shows them. */
export async function countOf(typeId: string) {
  const { rows } = await getDb().$client.query(
    "select count(*)::int as n from member_account_types where account_type_id = $1 and term_id = $2",
    [typeId, THIS_TERM],
  );
  return rows[0].n as number;
}

type Seed = {
  text: string;
  audience?: Record<string, unknown>;
  priority?: "standard" | "important";
  postAt?: string;
};

/** Posts (or schedules) an announcement the way the form's action does. */
export async function seedAnnouncement(poster: Person, input: Seed) {
  const result = await postAnnouncement(
    getDb(),
    { memberId: poster.id },
    { audience: { kind: "everyone" }, ...input },
  );
  if (!result.ok)
    throw new Error(`postAnnouncement: ${JSON.stringify(result)}`);
  return result.data.id as string;
}

export const toAccountTypes = (...types: { id: string }[]) => ({
  kind: "account-types",
  accountTypeIds: types.map((t) => t.id),
});

/** A page opened as another member, in a context of its own; close the context when done. */
export async function openAs(browser: Browser, email: string, path: string) {
  const context = await browser.newContext();
  await signIn(context, email);
  const page = await context.newPage();
  await page.goto(path);
  return { page, context };
}

// ---- screens ---------------------------------------------------------------

/** One announcement's row, by a word of its text. */
export const rowOf = (page: Page, text: string | RegExp) =>
  MAIN(page).getByRole("listitem").filter({ hasText: text }).first();

export const newButton = (page: Page) =>
  page
    .getByRole("button", { name: "New announcement" })
    .or(page.getByRole("link", { name: "New announcement" }));

export const tab = (page: Page, name: string | RegExp) =>
  page
    .getByRole("tab", { name })
    .or(MAIN(page).getByRole("link", { name }))
    .or(MAIN(page).getByRole("button", { name }));

export const textBox = (page: Page) =>
  page.getByRole("textbox", { name: /^Text/ }).first();

/** Opens Manage announcements and its form. */
export async function openForm(page: Page) {
  await page.goto("/announcements/manage");
  await click(newButton(page).first());
  await expect(textBox(page)).toBeVisible();
}

/** Works for a native <select> and for a custom one that opens a list. */
export async function choose(field: Locator, option: string | RegExp) {
  const isNative = await field.evaluate((el) => el.tagName === "SELECT");
  if (isNative) {
    await field.selectOption({ label: String(option) });
  } else {
    await click(field);
    await field
      .page()
      .getByRole("option", { name: option, exact: typeof option === "string" })
      .first()
      .click();
  }
}

// The app keeps recently left pages hidden in the document. Finding by label,
// placeholder or text reaches into them too, so these keep to what's on screen.
export const whoFor = (page: Page) =>
  page.getByLabel("Who it's for", { exact: true }).filter({ visible: true });
export const priority = (page: Page) =>
  page.getByLabel("Priority", { exact: true }).filter({ visible: true });

/** The green button that posts: "Post". */
export const postButton = (page: Page) =>
  page.getByRole("button", { name: /^Post( announcement)?$/ });

/**
 * The dialog that shows an announcement before it posts, is scheduled, or
 * tells the people an edit added.
 */
export const confirmDialog = (page: Page) =>
  page.getByRole("dialog", {
    name: /^(Post this to|Schedule this for|Save and notify) .+\?$/,
  });

/** Presses that dialog's green button. */
export async function confirmPost(page: Page) {
  await click(
    confirmDialog(page).getByRole("button", {
      name: /^(Post|Schedule|Save and notify)$/,
    }),
  );
}

/** The toast or flash with this text. */
export const said = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();

/** Picks a person, group, position or account type in the audience picker. */
export async function pickAudience(page: Page, name: string | RegExp) {
  const field = page
    .getByPlaceholder("Search people, groups and positions")
    .filter({ visible: true });
  await click(field);
  await page.keyboard.type(typeof name === "string" ? name : name.source);
  await click(page.getByRole("option", { name }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  else await page.keyboard.press("Escape");
}

/** Fills the text and posts to the audience as it stands; waits for "Posted.". */
export async function fillAndPost(page: Page, text: string) {
  await textBox(page).fill(text);
  await click(postButton(page));
  await confirmPost(page);
  await expect(said(page, "Posted.")).toBeVisible();
}

/** Pastes plain text into the textbox, as Ctrl+V of copied text does. */
export async function paste(page: Page, value: string) {
  await textBox(page).evaluate((el, v) => {
    const data = new DataTransfer();
    data.setData("text/plain", v);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, value);
}

// ---- images ----------------------------------------------------------------

export type Photo = { name: string; mimeType: string; buffer: Buffer };

/** A big JPEG made in a separate browser page (so the page under test is untouched). */
export async function makePhoto(
  browser: Browser,
  width: number,
  height: number,
  name = "Rush-flyer.jpg",
): Promise<Photo> {
  const scratch = await browser.newPage();
  try {
    const dataUrl = await scratch.evaluate(
      ([w, h]) => {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d")!;
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, "#ffe680");
        g.addColorStop(1, "#80e6ff");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 400; i++) {
          ctx.fillStyle = `hsl(${(i * 37) % 360} 70% 50%)`;
          ctx.beginPath();
          ctx.arc((i * 7919) % w, (i * 104729) % h, 20 + (i % 60), 0, 7);
          ctx.fill();
        }
        ctx.fillStyle = "#111";
        ctx.font = "bold 160px sans-serif";
        ctx.fillText("RUSH WEEK", w / 10, h / 2);
        return canvas.toDataURL("image/jpeg", 0.95);
      },
      [width, height],
    );
    return {
      name,
      mimeType: "image/jpeg",
      buffer: Buffer.from(dataUrl.split(",")[1]!, "base64"),
    };
  } finally {
    await scratch.close();
  }
}

/** Presses the upload field's button or link and picks the file in the chooser. */
export async function chooseImage(page: Page, file: Photo) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    click(
      page
        .getByText(/^choose files?$|^choose a file$/i)
        .filter({ visible: true })
        .first(),
    ),
  ]);
  await chooser.setFiles(file);
}

/** Width and height of image bytes, read in a separate browser page. */
export async function dimensions(
  browser: Browser,
  bytes: Buffer,
  type: string,
) {
  const scratch = await browser.newPage();
  try {
    return await scratch.evaluate(
      async ([b64, mime]) => {
        const blob = await (await fetch(`data:${mime};base64,${b64}`)).blob();
        const bitmap = await createImageBitmap(blob);
        return { width: bitmap.width, height: bitmap.height };
      },
      [bytes.toString("base64"), type],
    );
  } finally {
    await scratch.close();
  }
}

type Sent = {
  keys: string[];
  types: string[];
  read: () => Promise<{ key: string; bytes: Buffer; type: string }[]>;
};

/**
 * Watches the browser's direct uploads to the fake storage and remembers the
 * keys it sent to, so a test reads back exactly its own files.
 */
export function uploads(page: Page): Sent {
  const sent: Sent = {
    keys: [],
    types: [],
    read: async () =>
      Promise.all(
        sent.keys.map(async (key, i) => {
          const res = await fetch(
            `${r2URL}/__fake/object/${encodeURIComponent(key)}`,
          );
          expect(res.status, key).toBe(200);
          return {
            key,
            bytes: Buffer.from(await res.arrayBuffer()),
            // The fake storage always answers octet-stream, so the type is the
            // one the browser sent with its upload.
            type: sent.types[i] ?? "",
          };
        }),
      ),
  };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== r2URL || request.method() !== "PUT") return;
    sent.types.push(request.headers()["content-type"] ?? "");
    // The path is /<bucket>/<key>.
    sent.keys.push(
      decodeURIComponent(url.pathname.split("/").slice(2).join("/")),
    );
  });
  return sent;
}

// ---- time ------------------------------------------------------------------

export const TZ = "America/Los_Angeles";

/** "Fri, Mar 19, 9:00 AM", the way HQ writes a scheduled time. */
export const when = (d: Date) =>
  `${new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(d)}, ${new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hour: "numeric",
    minute: "2-digit",
  }).format(d)}`;

/** A day `days` ahead at noon UTC, so its date reads the same in any zone. */
export function daysAhead(days: number) {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + days,
      12,
    ),
  );
}

/** "Fri, Mar 19": a calendar day's button name. */
export const dayName = (d: Date) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(d);

/** Opens a date field's calendar, turns to the month and picks the day. */
export async function pickDate(page: Page, field: Locator, date: Date) {
  await click(field);
  const grid = page.getByRole("group", { name: /^[A-Z][a-z]+ \d{4}$/ });
  const month = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  for (let turns = 0; turns < 36; turns++) {
    const shown = new Date(
      `${(await grid.getAttribute("aria-label"))!} 1 12:00 UTC`,
    );
    const away = month(date) - month(shown);
    if (away === 0) break;
    await click(
      page.getByRole("button", {
        name: away > 0 ? "Next month" : "Previous month",
      }),
    );
  }
  await click(page.getByRole("button", { name: dayName(date), exact: true }));
}

/**
 * Chooses "Schedule…" and fills its dialog with a date and a quarter-hour
 * time ("9:00 AM"); leaves the dialog after "Schedule".
 */
export async function schedule(page: Page, date: Date, time: string) {
  await click(page.getByRole("button", { name: "More ways to post" }));
  await click(
    page
      .getByRole("menuitem", { name: "Schedule…" })
      .or(page.getByRole("menuitemradio", { name: "Schedule…" }))
      .or(page.getByRole("option", { name: "Schedule…" }))
      .first(),
  );
  const dialog = page.getByRole("dialog", {
    name: "Schedule the announcement",
  });
  await expect(dialog).toBeVisible();
  await pickDate(page, dialog.getByLabel(/^Date\b/), date);
  const field = dialog.getByLabel("Time", { exact: true });
  await field.fill(time);
  await field.press("Enter");
  await click(dialog.getByRole("button", { name: "Schedule", exact: true }));
  await expect(dialog).toBeHidden();
}
