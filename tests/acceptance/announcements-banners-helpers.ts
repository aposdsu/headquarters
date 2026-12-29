// Helpers for the banner and pop-up specs. Every test makes its own poster,
// account type and readers (announcements-helpers.ts) and posts only to its own
// account type, so a banner or a pop-up never reaches another test's members.
//
// The one audience that can't be made private is the executive board: the
// seeded board and admins read it too, and a pop-up opens a window over every
// page they load. A test that posts to the board therefore uses `seedQuiet`,
// which keeps its windows from starting until the banner is closed and the
// pop-up seen for everyone on the board it didn't make, and puts what follows
// in a try whose finally deletes the announcement. The admins' side of it is
// in announcements-banners-popups.test.ts, since a seeded admin who sees the
// window would block any other test signed in as them.
//
// What the helpers assume of the screens (the labels and button names below
// are the ones members read; where the screens give no exact accessible name
// the helpers say so):
// - the form's two optional sections are one button each, named "Show a banner"
//   and "Show a pop-up when members open the app", with aria-expanded;
// - the banner's fields are "Banner text", a radio group "Tone" (Urgent,
//   Warning, Notice) and, named after the date and time pickers' own
//   pattern ("Start date", "Start time"), "Show from date", "Show from time",
//   "Until date" and "Until time"; the pop-up's are "Title", "Text" (the
//   second textbox starting with "Text", after the announcement's own) and the
//   same four window fields, which come second when both sections are open;
// - a live banner is a strip with the poster's name, the text and a link named
//   "Read it", and an x button named "Dismiss"; several page with buttons
//   named "Previous banner" and "Next banner" and a line such as "1 of 3";
// - the pop-up window is a dialog named "News from the chapter" with its x and
//   its footer button both named "Close" (the x first), buttons "Previous" and
//   "Next" and a line such as "1 of 3" when there are several;
// - under each open section a block headed "What members see" holds a preview:
//   the banner strip with "Read it", or a small dialog headed "News from the
//   chapter".
import type { Browser, Locator, Page } from "@playwright/test";
import {
  deleteAnnouncement,
  postAnnouncement,
} from "../../server/actions/announcements.ts";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import { memberAccountTypes, members } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import {
  TZ,
  choose,
  daysAhead,
  pickDate,
  whoFor,
  type Person,
} from "./announcements-helpers";
import { THIS_TERM, tag } from "./roster-helpers";
import { PASSWORD } from "./sign-in-email-change-helpers";
import { click } from "./shell-helpers";

export { PASSWORD, tag };

export type Tone = "urgent" | "warning" | "notice";

/** The painted background of a banner in each tone: the flash variants' muted colors in light mode. */
export const TONE_BACKGROUND: Record<Tone, string> = {
  urgent: "rgb(255, 235, 233)",
  warning: "rgb(255, 248, 197)",
  notice: "rgb(221, 244, 255)",
};

// ---- seeding ---------------------------------------------------------------

const QUARTER = 15 * 60_000;

/** The wall-clock text the actions take ("2027-02-12T09:15"): the next quarter hour at or after `at`, in the chapter's zone. */
export function wall(at: Date): string {
  const rounded = new Date(Math.ceil(at.getTime() / QUARTER) * QUARTER);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(rounded)
      .map((part) => [part.type, part.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export const inDays = (days: number) =>
  wall(new Date(Date.now() + days * 86_400_000));

/** The banner fields of an announcement that shows a banner from now until `days` days ahead. */
export const bannerFor = (text: string, tone: Tone = "warning", days = 2) => ({
  bannerText: text,
  bannerTone: tone,
  bannerUntil: inDays(days),
});

/** The pop-up fields of an announcement that shows a pop-up from now until `days` days ahead. */
export const popupFor = (title: string, text: string, days = 2) => ({
  popupTitle: title,
  popupText: text,
  popupUntil: inDays(days),
});

type PostResult = {
  ok: boolean;
  data?: { id: string };
  error?: string;
  fieldErrors?: Record<string, string[]>;
};
// The input's banner and pop-up fields are new, so the call goes through a
// loose type: the file compiles before and after the code has them.
const post = postAnnouncement as unknown as (
  db: unknown,
  actor: { memberId: string },
  input: Record<string, unknown>,
) => Promise<PostResult>;

export type Input = {
  text: string;
  audience?: Record<string, unknown>;
  priority?: "standard" | "important";
  postAt?: string;
  bannerText?: string;
  bannerTone?: Tone;
  bannerFrom?: string | null;
  bannerUntil?: string | null;
  popupTitle?: string;
  popupText?: string;
  popupFrom?: string | null;
  popupUntil?: string | null;
};

/** Posts (or schedules) an announcement the way the form's action does, and returns its id. */
export async function seed(poster: Person, input: Input): Promise<string> {
  const result = await post(
    getDb(),
    { memberId: poster.id },
    { audience: { kind: "everyone" }, ...input },
  );
  if (!result.ok || !result.data)
    throw new Error(`postAnnouncement: ${JSON.stringify(result)}`);
  return result.data.id;
}

/** Deletes an announcement the way Manage announcements does, ending its banner and pop-up. */
export async function remove(poster: Person, id: string) {
  await deleteAnnouncement(getDb(), { memberId: poster.id }, { id });
}

/** A made member of the type, with a password to sign in with on the sign-in page. */
export async function makeReaderWithPassword(typeId: string) {
  const email = `reader-${tag()}@example.test`;
  const lastName = `Reader${tag()}`;
  const { id: accountId } = await createAccount(getDb(), {
    email,
    password: PASSWORD,
    name: `Rae ${lastName}`,
  });
  const [m] = await getDb()
    .insert(members)
    .values({ firstName: "Rae", lastName, email, accountId })
    .returning({ id: members.id });
  await getDb()
    .insert(memberAccountTypes)
    .values({ memberId: m!.id, termId: THIS_TERM, accountTypeId: typeId });
  return { id: m!.id, email, lastName };
}

// ---- what the database holds -------------------------------------------------

const query = async (sql: string, ...params: unknown[]) =>
  (await getDb().$client.query(sql, params)).rows as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The announcement's stored row. */
export const stored = async (id: string) =>
  (await query("select * from announcements where id = $1", id))[0];

/** The announcement, found by its text. */
export const idOfText = async (text: string) =>
  (await query("select id from announcements where text = $1", text))[0]?.id as
    string | undefined;

/** The keys of the scheduled jobs that mention this announcement. */
export async function jobKeysFor(id: string) {
  return (
    await query("select key from scheduled_job where key like $1", `%${id}%`)
  ).map((r) => r.key as string);
}

/** What a member closed or saw, or null when they did neither. */
export async function dismissal(announcementId: string, memberId: string) {
  const row = (
    await query(
      "select banner_closed_at, popup_seen_at from announcement_dismissals where announcement_id = $1 and member_id = $2",
      announcementId,
      memberId,
    )
  )[0];
  return row
    ? {
        bannerClosed: row.banner_closed_at !== null,
        popupSeen: row.popup_seen_at !== null,
      }
    : null;
}

export async function memberIdOf(email: string): Promise<string> {
  return (
    await query(
      'select m.id from members m join "user" a on a.id = m.account_id where a.email = $1',
      email,
    )
  )[0]!.id;
}

/** The member has already seen the pop-up, as if they had closed its window. */
export const markSeen = (announcementId: string, memberId: string) =>
  query(
    `insert into announcement_dismissals (announcement_id, member_id, popup_seen_at)
     values ($1, $2, now())
     on conflict (announcement_id, member_id) do update set popup_seen_at = now()`,
    announcementId,
    memberId,
  );

/** Moves a window into the past, as if its time had run out. */
export const endWindow = (id: string, which: "banner" | "popup") =>
  query(
    `update announcements set ${which}_from = now() - interval '2 hours',
       ${which}_until = now() - interval '1 minute' where id = $1`,
    id,
  );

/** Moves a window to tomorrow, as if it hadn't begun. */
export const delayWindow = (id: string, which: "banner" | "popup") =>
  query(
    `update announcements set ${which}_from = now() + interval '1 day',
       ${which}_until = now() + interval '2 days' where id = $1`,
    id,
  );

/**
 * Moves a window's start to five or six minutes ago, whichever is not on a
 * quarter hour, so it reads as having begun earlier today at a time the
 * time lists don't hold, whatever minute the test runs at.
 */
export const startEarlierToday = (id: string, which: "banner" | "popup") =>
  query(
    `update announcements set ${which}_from = now() - (
       case when extract(minute from now() - interval '5 minutes')::int % 15 = 0
         then 6 else 5 end
     ) * interval '1 minute' where id = $1`,
    id,
  );

/**
 * Closes the banner and sees the pop-up for everyone on the executive board
 * and every admin except the people kept, so a test that posts to the board
 * doesn't put a banner or a window in front of other tests' seeded board
 * members and admins.
 */
export const hushOthers = (id: string, keep: string[] = []) =>
  query(
    `insert into announcement_dismissals (announcement_id, member_id, banner_closed_at, popup_seen_at)
     select $1, m.id, now(), now() from members m
     where m.id <> all($2::uuid[]) and (
       exists (select 1 from admins a where a.member_id = m.id)
       or exists (
         select 1 from position_holders ph
           join positions p on p.id = ph.position_id
           join groups g on g.id = p.group_id
         where ph.member_id = m.id and g.is_executive_board
       )
     )
     on conflict (announcement_id, member_id)
       do update set banner_closed_at = now(), popup_seen_at = now()`,
    id,
    keep,
  );

/**
 * Posts an announcement for the executive board (or any audience that reaches
 * the seeded board and admins) without anyone else seeing its banner or
 * pop-up: its windows start tomorrow while everyone but the people kept is
 * quieted, then start a minute ago. If anything fails on the way it is deleted
 * again before the error goes on, so a failed test leaves nothing behind that
 * could open a window over another test's page. The caller puts everything
 * that follows inside a try whose finally calls `remove`.
 */
export async function seedQuiet(
  poster: Person,
  input: Input,
  keep: string[],
): Promise<string> {
  const id = await seed(poster, {
    ...input,
    ...(input.bannerText ? { bannerFrom: inDays(1) } : {}),
    ...(input.popupTitle ? { popupFrom: inDays(1) } : {}),
  });
  try {
    await hushOthers(id, keep);
    await query(
      "update announcements set banner_from = now() - interval '1 minute' where id = $1 and banner_from is not null",
      id,
    );
    await query(
      "update announcements set popup_from = now() - interval '1 minute' where id = $1 and popup_from is not null",
      id,
    );
  } catch (error) {
    await remove(poster, id);
    throw error;
  }
  return id;
}

// ---- the form ----------------------------------------------------------------

export type Section = "banner" | "popup";

export const sectionRow = (page: Page, section: Section) =>
  page.getByRole("button", {
    name:
      section === "banner"
        ? /^Show a banner/
        : /^Show a pop-up when members open the app/,
  });

/** Opens the section if it's collapsed. */
export async function openSection(page: Page, section: Section) {
  const row = sectionRow(page, section);
  if ((await row.getAttribute("aria-expanded")) !== "true") await click(row);
  await expect(row).toHaveAttribute("aria-expanded", "true");
}

export const bannerText = (page: Page) =>
  page.getByRole("textbox", { name: /^Banner text/ });
export const toneChoice = (page: Page, tone: string) =>
  page.getByRole("radiogroup", { name: "Tone" }).getByRole("radio", {
    name: tone,
  });
export const popupTitle = (page: Page) =>
  page.getByRole("textbox", { name: /^Title/ });
/** The pop-up's own text: the form's second textbox starting "Text". */
export const popupText = (page: Page) =>
  page.getByRole("textbox", { name: /^Text/ }).last();

/** One of a section's four window fields; the pop-up's come after the banner's when both are open. */
export function windowField(
  page: Page,
  section: Section,
  name: "Show from" | "Until",
  kind: "date" | "time",
): Locator {
  const all = page.getByLabel(new RegExp(`^${name} ${kind}\\b`));
  return section === "banner" ? all.first() : all.last();
}

/** Types into a time field, or picks from its list when it isn't typed into. */
export async function setTime(page: Page, field: Locator, time: string) {
  if (await field.evaluate((el) => el.tagName === "INPUT")) {
    await field.fill(time);
    await field.press("Enter");
  } else {
    await click(field);
    await page.getByRole("option", { name: time, exact: true }).click();
  }
}

/** Sets a section's "Until" to a day `days` ahead at the time given. */
export async function setUntil(
  page: Page,
  section: Section,
  days: number,
  time = "9:00 AM",
) {
  await pickDate(
    page,
    windowField(page, section, "Until", "date"),
    daysAhead(days),
  );
  await setTime(page, windowField(page, section, "Until", "time"), time);
}

/** Limits the audience to one account type, as the other form tests do. */
export async function limitTo(page: Page, type: { plural: string }) {
  await choose(whoFor(page), "Some account types");
  await page.getByRole("checkbox", { name: /^Actives/ }).uncheck();
  await page.getByRole("checkbox", { name: new RegExp(type.plural) }).check();
}

/** The block under an open section that begins "What members see". */
export const preview = (page: Page, section: Section) =>
  page
    .locator("div, section, aside")
    .filter({ hasText: "What members see" })
    .filter({
      hasText: section === "banner" ? "Read it" : "News from the chapter",
    })
    .last();

/**
 * Sends a click event straight to the control. A preview is inert, so the
 * browser doesn't aim a real click at it: a forced click lands on whatever is
 * drawn at that spot (on a phone, the app bar the control scrolled under).
 * What a preview's controls do with a click that reaches them is nothing.
 */
export const pressInert = (target: Locator) => target.dispatchEvent("click");

// ---- the screens members see ---------------------------------------------------

/** The banner showing: the nearest block around its "Read it" link that holds this text. */
export const bannerOf = (page: Page, text: string) =>
  page
    .getByRole("link", { name: "Read it" })
    .locator(`xpath=ancestor::*[contains(normalize-space(.), "${text}")][1]`);

export const readIt = (page: Page) =>
  page.getByRole("link", { name: "Read it" });
export const dismiss = (page: Page) =>
  page.getByRole("button", { name: "Dismiss" });
export const previousBanner = (page: Page) =>
  page.getByRole("button", { name: "Previous banner" });
export const nextBanner = (page: Page) =>
  page.getByRole("button", { name: "Next banner" });

/** The first painted background at or above the element: what a person sees behind it. */
export const paintedUnder = (target: Locator): Promise<string> =>
  target.evaluate((el) => {
    let node: Element | null = el;
    while (node) {
      const bg = getComputedStyle(node).backgroundColor;
      if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
      node = node.parentElement;
    }
    return "none";
  });

/** What a label looks like: its text, background and border colors. */
export const labelLook = (target: Locator) =>
  target.evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.color, s.backgroundColor, s.borderTopColor].join(" | ");
  });

export const popupWindow = (page: Page) =>
  page.getByRole("dialog", { name: "News from the chapter" });
/** The window's x, which comes before its footer's Close. */
export const popupX = (page: Page) =>
  popupWindow(page).getByRole("button", { name: "Close" }).first();
export const popupClose = (page: Page) =>
  popupWindow(page).getByRole("button", { name: "Close" }).last();
export const nextPopup = (page: Page) =>
  popupWindow(page).getByRole("button", { name: "Next", exact: true });
export const previousPopup = (page: Page) =>
  popupWindow(page).getByRole("button", { name: "Previous", exact: true });

/** The page has finished loading and starting up, so a window that was going to open has. */
export const settle = (page: Page) => page.waitForLoadState("networkidle");

/** A member's page, in a context of their own, loaded with the pop-up (if any) left open. */
export async function visit(browser: Browser, email: string, path = "/") {
  const context = await browser.newContext();
  await signIn(context, email);
  const page = await context.newPage();
  await page.goto(path);
  return { page, context };
}

/** Signs in on the sign-in page with an email and password. */
export async function signInWithForm(page: Page, email: string) {
  // Sign-ins are limited per client address, so each one comes from a new address.
  await page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
}
