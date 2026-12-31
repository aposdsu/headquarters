// Pinning announcements on Manage announcements.
// An officer can pin up to 3 of the announcements they can manage. A reader
// never sees more than 3 as pinned: when more are visible to them (say an
// executive-board pin the officer couldn't see), only the 3 most recently
// pinned show the Pinned label and come first; the rest sit in their place by
// posting date with no label, and nobody learns a hidden one exists.
// Pins are shared by the whole chapter, so these run apart from the rest:
// each takes every pin off first and again when it ends.
// Most tests post only to an account type of their own.
import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  MAIN,
  makeAudience,
  makeBoardMember,
  makePoster,
  openAs,
  rowOf,
  said,
  seedAnnouncement,
  tab,
  tag,
  toAccountTypes,
  daysAhead,
} from "./announcements-helpers";
import { openNotifications, rows } from "./notifications-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const MANAGE = "/announcements/manage";
const moreFor = (r: ReturnType<typeof rowOf>) =>
  r.getByRole("button", { name: /^More for .*announcement$/ });
const pinnedRows = (page: Page) =>
  MAIN(page)
    .getByRole("listitem")
    .filter({ has: page.getByText("Pinned", { exact: true }) });

/** Takes every pin off, one row at a time, as an officer would. */
async function unpinAll(page: Page) {
  await page.goto(MANAGE);
  for (let guard = 0; guard < 10; guard++) {
    const first = pinnedRows(page).first();
    if (!(await first.isVisible().catch(() => false))) return;
    await click(moreFor(first));
    await click(page.getByRole("menuitem", { name: "Unpin" }));
    await expect(said(page, "Unpinned.")).toBeVisible();
    await page.reload();
  }
}

/** The order the rows of these texts come in on the page. */
async function order(page: Page, texts: string[]) {
  const all = await MAIN(page).getByRole("listitem").allInnerTexts();
  return texts
    .map((t) => ({ t, at: all.findIndex((x) => x.includes(t)) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.t);
}

async function pin(page: Page, text: string) {
  await click(moreFor(rowOf(page, text)));
  await click(page.getByRole("menuitem", { name: "Pin to top" }));
  await expect(said(page, "Pinned.")).toBeVisible();
}

test("Confirm pinning moves an announcement first with a Pinned label on Manage announcements, Announcements and home, newest pinned first, says 'Pinned.' and notifies nobody, and Unpin puts it back with 'Unpinned.'", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const poster = await makePoster();
  const { type, readers } = await makeAudience("Pins");
  const [a, b, c] = ["Alpha", "Bravo", "Charlie"].map((w) => `${w} ${tag()}`);
  for (const text of [a!, b!, c!]) {
    await seedAnnouncement(poster, { text, audience: toAccountTypes(type) });
  }
  const all = [a!, b!, c!];

  await signIn(context, poster.email);
  try {
    await unpinAll(page);
    await page.goto(MANAGE);
    await expect.poll(() => order(page, all)).toEqual([c, b, a]);
    await expect(
      rowOf(page, a!).getByText("Pinned", { exact: true }),
    ).toHaveCount(0);

    await pin(page, a!);
    await pin(page, b!);
    await expect.poll(() => order(page, all)).toEqual([b, a, c]);
    const first = rowOf(page, b!);
    await expect(first.getByText("Pinned", { exact: true })).toBeVisible();
    await expect(moreFor(rowOf(page, a!))).toBeVisible();
    await click(moreFor(rowOf(page, a!)));
    await expect(page.getByRole("menuitem", { name: "Unpin" })).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Pin to top" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await shot(page, testInfo, "pinned-on-manage");

    const reader = await openAs(browser, readers[0]!.email, "/announcements");
    try {
      await expect.poll(() => order(reader.page, all)).toEqual([b, a, c]);
      await expect(
        rowOf(reader.page, b!).getByText("Pinned", { exact: true }),
      ).toBeVisible();
      await expect(
        rowOf(reader.page, c!).getByText("Pinned", { exact: true }),
      ).toHaveCount(0);
      await reader.page.goto("/");
      await expect.poll(() => order(reader.page, all)).toEqual([b, a, c]);
      await expect(
        rowOf(reader.page, a!).getByText("Pinned", { exact: true }),
      ).toBeVisible();

      // Posting told the reader three times; pinning added nothing.
      await openNotifications(reader.page);
      await expect(rows(reader.page, /posted an announcement/)).toHaveCount(3);
    } finally {
      await reader.context.close();
    }

    await click(moreFor(rowOf(page, b!)));
    await click(page.getByRole("menuitem", { name: "Unpin" }));
    await expect(said(page, "Unpinned.")).toBeVisible();
    await expect.poll(() => order(page, all)).toEqual([a, c, b]);
    await expect(
      rowOf(page, b!).getByText("Pinned", { exact: true }),
    ).toHaveCount(0);
  } finally {
    await unpinAll(page);
  }
});

test("Confirm with 3 announcements pinned, Pin to top is disabled on a fourth with 'Up to 3 can be pinned. Unpin one first.', and unpinning one enables it", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Limit");
  const texts = ["One", "Two", "Three", "Four"].map((w) => `${w} ${tag()}`);
  for (const text of texts) {
    await seedAnnouncement(poster, { text, audience: toAccountTypes(type) });
  }
  const [one, two, three, four] = texts as [string, string, string, string];

  await signIn(context, poster.email);
  try {
    await unpinAll(page);
    await page.goto(MANAGE);
    await pin(page, one);
    await pin(page, two);
    await pin(page, three);

    await click(moreFor(rowOf(page, four)));
    const pinItem = page.getByRole("menuitem", { name: "Pin to top" });
    await expect(pinItem).toBeDisabled();
    await expect(
      page.getByText("Up to 3 can be pinned. Unpin one first."),
    ).toBeVisible();
    await shot(page, testInfo, "pin-limit");
    await page.keyboard.press("Escape");

    await click(moreFor(rowOf(page, one)));
    await click(page.getByRole("menuitem", { name: "Unpin" }));
    await expect(said(page, "Unpinned.")).toBeVisible();

    await click(moreFor(rowOf(page, four)));
    await expect(pinItem).toBeEnabled();
    await expect(
      page.getByText("Up to 3 can be pinned. Unpin one first."),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
  } finally {
    await unpinAll(page);
  }
});

test("Confirm a posted row's menu holds Edit…, Pin to top and Delete…, and a scheduled row's menu holds only Delete…", async ({
  context,
  page,
}, testInfo) => {
  const poster = await makePoster();
  const { type } = await makeAudience("Menu");
  const posted = `Posted ${tag()}`;
  const later = `Later ${tag()}`;
  await seedAnnouncement(poster, {
    text: posted,
    audience: toAccountTypes(type),
  });
  await seedAnnouncement(poster, {
    text: later,
    audience: toAccountTypes(type),
    postAt: `${daysAhead(3).toISOString().slice(0, 10)}T09:00`,
  });

  await signIn(context, poster.email);
  await page.goto(MANAGE);
  await click(moreFor(rowOf(page, posted)));
  for (const name of ["Edit…", "Pin to top", "Delete…"]) {
    await expect(page.getByRole("menuitem", { name })).toBeVisible();
  }
  await page.keyboard.press("Escape");

  await click(tab(page, /^Scheduled/));
  await click(moreFor(rowOf(page, later)));
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await expect(page.getByRole("menuitem", { name: "Delete…" })).toBeVisible();
  await shot(page, testInfo, "scheduled-row-menu");
  // The page is checked for accessibility after the test, with no menu open.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
});

const clearPins = () =>
  getDb().$client.query("update announcements set pinned_at = null");

test("Confirm when 4 announcements a reader can see are pinned, only the 3 most recently pinned show Pinned and come first on Announcements, home and Manage announcements, and the oldest pinned sits by date with no label", async ({
  context,
  page,
  browser,
}) => {
  const poster = await makePoster();
  const { readers } = await makeAudience("Over");
  const board = await makeBoardMember();
  const [a, b, c, d, e] = ["Aa", "Bb", "Cc", "Dd", "Ee"].map(
    (w) => `${w} ${tag()}`,
  ) as [string, string, string, string, string];
  const ids: string[] = [];
  for (const text of [a, b, c, d, e]) {
    ids.push(await seedAnnouncement(poster, { text }));
  }
  // e is unpinned and posted after b, so by date it comes before b.
  for (const [i, hoursAgo] of [
    [1, 2],
    [4, 1],
  ] as const) {
    await getDb().$client.query(
      "update announcements set posted_at = now() - make_interval(hours => $1) where id = $2",
      [hoursAgo, ids[i]],
    );
  }

  await clearPins();
  try {
    // Pinned most recently first: c, a, d; b is the oldest pin.
    const minutesAgo: Record<string, number> = {
      [c]: 1,
      [a]: 2,
      [d]: 3,
      [b]: 4,
    };
    for (const [i, text] of [a, b, c, d].entries()) {
      await getDb().$client.query(
        "update announcements set pinned_at = now() - make_interval(mins => $1) where id = $2",
        [minutesAgo[text], ids[i]],
      );
    }
    const all = [a, b, c, d, e];
    const expected = [c, a, d, e, b];

    // Home shows only the first 3, so the unlabelled one may not fit there.
    const check = async (p: Page, shown = expected) => {
      await expect.poll(() => order(p, all)).toEqual(shown);
      for (const text of [c, a, d]) {
        await expect(
          rowOf(p, text).getByText("Pinned", { exact: true }),
        ).toBeVisible();
      }
      await expect(
        rowOf(p, b).getByText("Pinned", { exact: true }),
      ).toHaveCount(0);
    };

    const reader = await openAs(browser, readers[0]!.email, "/announcements");
    try {
      await check(reader.page);
      await reader.page.goto("/");
      await check(reader.page, [c, a, d]);
    } finally {
      await reader.context.close();
    }

    await signIn(context, board.email);
    await page.goto(MANAGE);
    await check(page);
  } finally {
    await clearPins();
  }
});
