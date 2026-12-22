import { signIn } from "../support/auth";
import { getDb } from "../../server/db/index.ts";
import { calendars } from "../../server/db/schema.ts";
import { test, expect, checkAccessibility } from "../support/test";
import { makeAudienceEvent } from "./events-helpers";
import { makeMember, tag } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  choice,
  EMAIL_DOMAIN,
  openSearch,
  recordResponses,
  result,
} from "./search-helpers";
import {
  holdNavigation,
  ready,
  typeAndBack,
  typeAndClick,
  typeThen,
} from "./typed-link-helpers";

// The Search page (/search?q=...&types=...). Chips carry their counts ("Members 1").

needsDatabase();

const ALL = "members,groups,events,pages";
const queryField = (page: import("@playwright/test").Page) =>
  page
    .getByRole("main")
    .getByRole("searchbox")
    .or(page.getByRole("main").getByRole("textbox", { name: /search/i }))
    .first();

/** On a phone the filters are behind the Filter button; on a desktop they're a column. */
async function showFilters(page: import("@playwright/test").Page) {
  if (isPhone(page)) await click(page.getByRole("button", { name: /^Filter/ }));
}

test("Confirm the page shows the query, the result count and each type with its count, and changing the query searches again after a pause and updates the address", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=okafor&types=${ALL}`);
  await expect(queryField(page)).toHaveValue("okafor");
  await expect(page.getByText("1 result", { exact: true })).toBeVisible();
  await expect(choice(page, "Members 1")).toBeVisible();
  await expect(choice(page, "Groups and positions 0")).toBeVisible();
  await expect(choice(page, "Events 0")).toBeVisible();
  await expect(choice(page, "Pages 0")).toBeVisible();
  await shot(page, testInfo, "search-page");
  await queryField(page).fill("jamie");
  await expect(page).toHaveURL(/q=jamie/);
  await expect(choice(page, "Members 1")).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("link", { name: /Jamie Chen/ }),
  ).toBeVisible();
});

test("Confirm the Filter panel shows only the fields for the types that are on", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/search?q=a&types=members");
  await showFilters(page);
  await expect(
    page.getByText("Member status", { exact: true }).first(),
  ).toBeVisible();
  for (const hidden of ["Date", "Calendar", "Posted by", "Blog category"]) {
    await expect(page.getByText(hidden, { exact: true })).toHaveCount(0);
  }
  await page.goto("/search?q=a&types=events");
  await showFilters(page);
  await expect(page.getByText("Date", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByText("Calendar", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Member status", { exact: true })).toHaveCount(0);
});

test("Confirm Sort reorders the results: Best match puts the exact name first, A–Z puts it by the alphabet", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/search?q=requirements&types=pages");
  const main = page.getByRole("main");
  const exact = main.getByRole("link", { name: /^Requirements/ });
  const manage = main.getByRole("link", { name: /^Manage requirements/ });
  const above = async () =>
    (await exact.boundingBox())!.y < (await manage.boundingBox())!.y;
  await expect(exact).toBeVisible();
  await expect(manage).toBeVisible();
  expect(await above(), "Best match: the exact name first").toBe(true);
  await click(page.getByRole("button", { name: /^Sort/ }));
  await click(
    page
      .getByRole("menuitemradio", { name: "A–Z" })
      .or(page.getByRole("menuitem", { name: "A–Z" })),
  );
  await expect.poll(above).toBe(false);
});

test("Confirm an empty query and a query with no match show their states", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=&types=${ALL}`);
  await expect(
    page.getByText("Search members, groups, events and pages."),
  ).toBeVisible();
  await page.goto(`/search?q=zzqqxx&types=${ALL}`);
  await expect(page.getByText('Nothing matches "zzqqxx".')).toBeVisible();
});

test("Confirm the Search page sends no other member's email address to the browser", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const bodies = recordResponses(page);
  await page.goto(`/search?q=jamie.chen&types=${ALL}`);
  await expect(
    page.getByRole("main").getByRole("link", { name: /Jamie Chen/ }),
  ).toBeVisible();
  const others = (await bodies())
    .split(/[\s"'<>,\\]+/)
    .filter((w) => w.endsWith(EMAIL_DOMAIN) && w !== SEEDED.plain);
  expect(others, "other members' emails in responses").toEqual([]);
});

test("Confirm choosing a calendar shows a chip named by its visible text followed by ', remove', the page passes axe with the chip showing, and pressing the chip removes the filter", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [rush] = await getDb()
    .insert(calendars)
    .values({ name: `Rush ${t}`, color: "blue" })
    .returning({ id: calendars.id });
  await makeAudienceEvent({
    title: `On Rush ${t}`,
    calendarId: rush!.id,
    whoCanSee: "everyone",
  });
  await makeAudienceEvent({ title: `Plain ${t}`, whoCanSee: "everyone" });
  const results = page.getByRole("main");
  const onRush = results.getByRole("link", {
    name: new RegExp(`On Rush ${t}`),
  });
  const plain = results.getByRole("link", { name: new RegExp(`Plain ${t}`) });

  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=${t}&types=events`);
  await expect(onRush).toBeVisible();
  await expect(plain).toBeVisible();

  await showFilters(page);
  await page
    .getByRole("combobox", { name: "Calendar" })
    .selectOption({ label: `Rush ${t}` });
  if (isPhone(page)) await page.keyboard.press("Escape");

  const chip = results.getByRole("button", {
    name: `Calendar Rush ${t}, remove`,
    exact: true,
  });
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(`Calendar Rush ${t}`);
  await expect(onRush).toBeVisible();
  await expect(plain).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "calendar-chip");

  await click(chip);
  await expect(chip).toHaveCount(0);
  await expect(page).not.toHaveURL(/calendar=/);
  await expect(plain).toBeVisible();
});

test.describe("following a link right after typing on the Search page", () => {
  // A service worker's requests can't be held back by the test.
  test.use({ serviceWorkers: "block" });

  type Page = import("@playwright/test").Page;

  /** The Search page showing one member of the test's own. */
  async function onResults(context: Parameters<typeof signIn>[0], page: Page) {
    const t = tag();
    const member = await makeMember({ lastName: `Followed${t}` });
    await signIn(context, SEEDED.plain);
    await page.goto(`/search?q=Followed${t}&types=${ALL}`);
    const found = page
      .getByRole("main")
      .getByRole("link", { name: new RegExp(`Followed${t}`) });
    await expect(found).toBeVisible();
    return { t, found, profile: `/members/${member.id}` };
  }

  /** The menu's Members on a desktop; a phone's is in a drawer, so its bell. */
  const menuLink = (page: Page) =>
    isPhone(page)
      ? {
          href: "/notifications",
          link: page
            .getByRole("link", { name: /^Notifications/ })
            .filter({ visible: true })
            .first(),
        }
      : {
          href: "/members",
          link: page
            .getByRole("link", { name: "Members", exact: true })
            .filter({ visible: true })
            .first(),
        };

  for (const how of ["clicked", "opened with Enter"] as const)
    for (const what of ["a menu link", "a result"] as const)
      test(`Confirm ${what} on the Search page opens when it's ${how} right after typing`, async ({
        context,
        page,
      }, testInfo) => {
        test.skip(
          isPhone(page) && (what === "a result" || how !== "clicked"),
          "Only the menu's links differ on a phone, which has no Enter key.",
        );
        const { t, found, profile } = await onResults(context, page);
        const { href, link } =
          what === "a result" ? { href: profile, link: found } : menuLink(page);
        await ready(page, queryField(page));
        const hold = await holdNavigation(page, (url) => url.pathname === href);

        if (how === "clicked") {
          await typeAndClick(queryField(page), `zz ${t}`, link);
        } else {
          await link.focus();
          await typeThen(page, queryField(page), `zz ${t}`, () =>
            page.keyboard.press("Enter"),
          );
        }

        await hold.passed();
        await expect(page).toHaveURL((url) => url.pathname === href);
        await shot(page, testInfo, "followed-after-typing");
      });

  for (const opens of [
    "the search window",
    "the menu drawer",
    "the account menu",
  ] as const)
    test(`Confirm opening ${opens} on the Search page right after typing still searches for the words`, async ({
      context,
      page,
    }, testInfo) => {
      test.skip(
        opens === "the search window" && isPhone(page),
        "A phone's way to Search is inside the menu drawer.",
      );
      test.skip(
        opens === "the menu drawer" && !isPhone(page),
        "Only a phone has the menu button.",
      );
      const { t } = await onResults(context, page);
      const control = (
        opens === "the search window"
          ? page.getByRole("link", { name: "Search", exact: true })
          : page.getByRole("button", {
              name: opens === "the menu drawer" ? "Open menu" : /Brooks$/,
            })
      ).filter({ visible: true });
      const opened =
        opens === "the account menu"
          ? page.getByRole("menu")
          : page.getByRole("dialog");
      await expect(control).toBeVisible();
      await ready(page, queryField(page));

      // These have an address of their own for when JavaScript is off; with it
      // on, they open over the page and the member stays.
      if (opens === "the account menu") {
        // It opens on the press of a real pointer, which a script's click isn't.
        const box = (await control.boundingBox())!;
        await typeThen(page, queryField(page), `zz ${t}`, () =>
          page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
        );
      } else {
        await typeAndClick(queryField(page), `zz ${t}`, control);
      }

      await expect(opened).toBeVisible();
      await expect(page).toHaveURL(
        (url) => url.searchParams.get("q") === `zz ${t}`,
      );
      await shot(page, testInfo, "searched-behind");
      await page.keyboard.press("Escape");
      await expect(opened).toHaveCount(0);
      await expect(queryField(page)).toHaveValue(`zz ${t}`);
    });

  test("Confirm turning a type off right after typing on the Search page turns it off and keeps what was typed", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "The type choices work the same at any width.");
    const { t } = await onResults(context, page);
    const pages = page
      .getByRole("main")
      .getByRole("button", { name: /^Pages \d+$/ });
    await ready(page, queryField(page));
    const hold = await holdNavigation(
      page,
      (url) => url.searchParams.get("types") === "members,groups,events",
    );

    await typeAndClick(queryField(page), `Followed ${t}`, pages);

    await hold.passed();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("q") === `Followed ${t}` &&
        url.searchParams.get("types") === "members,groups,events",
    );
    await expect(queryField(page)).toHaveValue(`Followed ${t}`);
  });

  /**
   * Does `act`, which asks the server for the address `matches` picks out, and
   * returns once the page has asked and is still waiting. `stillLoading` says
   * whether it has had no answer yet, so a test can't pass by looking, or
   * making its next choice, after the answer arrived. `arrived` waits for it.
   */
  async function whileLoading(
    page: Page,
    matches: (url: URL) => boolean,
    act: () => Promise<void>,
  ) {
    const hold = await holdNavigation(page, matches);
    const asked = page.waitForRequest((request) => {
      const headers = request.headers();
      return (
        matches(new URL(request.url())) &&
        !!headers["rsc"] &&
        !headers["next-router-prefetch"] &&
        !headers["next-router-segment-prefetch"]
      );
    });
    await act();
    const first = await asked;
    let answered = false;
    page.on("response", (response) => {
      if (response.request() === first) answered = true;
    });
    return {
      hold,
      stillLoading: () => !answered,
      async arrived() {
        await hold.passed();
        await (await first.response())?.finished();
      },
    };
  }

  /** Turns Pages off and returns while the answer to that is still to come. */
  async function turnPagesOff(page: Page) {
    await ready(page, queryField(page));
    return whileLoading(
      page,
      (url) => url.searchParams.get("types") === "members,groups,events",
      () => click(typeChoice(page, "Pages")),
    );
  }

  const typeChoice = (page: Page, label: string) =>
    page
      .getByRole("main")
      .getByRole("button", { name: new RegExp(`^${label} \\d+$`) });

  test("Confirm turning off a second type on the Search page right after the first, while it's still loading, leaves both off", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "The type choices work the same at any width.");
    await onResults(context, page);
    const { hold, stillLoading } = await turnPagesOff(page);

    await click(typeChoice(page, "Events"));
    expect(stillLoading(), "the first choice had no answer yet").toBe(true);

    await hold.passed();
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("types") === "members,groups",
    );
  });

  test("Confirm typing on the Search page right after turning a type off, while it's still loading, keeps the type off and the words", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "The type choices work the same at any width.");
    const { t } = await onResults(context, page);
    const { hold, stillLoading } = await turnPagesOff(page);

    await queryField(page).fill(`Followed ${t}`);
    expect(stillLoading(), "the first choice had no answer yet").toBe(true);

    await hold.passed();
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("q") === `Followed ${t}` &&
        url.searchParams.get("types") === "members,groups,events",
    );
  });

  test("Confirm a type turned off on the Search page shows off while it's still loading, and choosing it again turns it back on", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "The type choices work the same at any width.");
    await onResults(context, page);
    const pages = typeChoice(page, "Pages");
    const { stillLoading, arrived } = await turnPagesOff(page);

    await expect(pages).toHaveAttribute("aria-pressed", "false", {
      timeout: 1_000,
    });
    expect(stillLoading(), "the choice had no answer yet").toBe(true);

    await click(pages);
    await arrived();
    // Nothing on the page is still waiting for an answer.
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    await expect(pages).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("types") === ALL,
    );
  });

  test("Confirm a sort chosen on the Search page shows on the Sort button while it's still loading", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "The Sort button works the same at any width.");
    await onResults(context, page);
    await ready(page, queryField(page));
    await click(page.getByRole("button", { name: /^Sort/ }));
    const { stillLoading } = await whileLoading(
      page,
      (url) => url.searchParams.get("sort") === "newest",
      () => click(page.getByRole("menuitemradio", { name: "Newest" })),
    );

    await expect(
      page.getByRole("button", { name: "Sort: Newest" }),
    ).toBeVisible({ timeout: 1_000 });
    expect(stillLoading(), "the choice had no answer yet").toBe(true);
  });

  /**
   * Back on the Search page: the field, the address and the results are all of
   * `words`, which find `shows` and no longer `gone`.
   */
  async function expectSearched(
    page: Page,
    words: string,
    shows: string,
    gone: string,
  ) {
    const results = page.getByRole("main");
    await expect(queryField(page)).toHaveValue(words);
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/search" && url.searchParams.get("q") === words,
    );
    await expect(
      results.getByRole("link", { name: new RegExp(shows) }),
    ).toBeVisible();
    await expect(
      results.getByRole("link", { name: new RegExp(gone) }),
    ).toHaveCount(0);
  }

  test("Confirm Back to the Search page, after a result is followed right after typing, shows the typed words with their results", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "Back works the same at any width.");
    const { t, found, profile } = await onResults(context, page);
    await makeMember({ lastName: `Other${t}` });
    await ready(page, queryField(page));

    await typeAndClick(queryField(page), `Other${t}`, found);
    await expect(page).toHaveURL((url) => url.pathname === profile);
    await expect(
      page.getByRole("heading", { name: new RegExp(`Followed${t}`) }),
    ).toBeVisible();
    await page.goBack();

    await expectSearched(page, `Other${t}`, `Other${t}`, `Followed${t}`);
  });

  test("Confirm Back to the Search page, after a link is followed right after typing while the search is loading, shows the typed words with their results", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "Back works the same at any width.");
    const { t } = await onResults(context, page);
    await makeMember({ lastName: `Other${t}` });
    // The menu's link: the results make way for placeholders while they load.
    const { href, link } = menuLink(page);
    await ready(page, queryField(page));
    const { stillLoading, arrived } = await whileLoading(
      page,
      (url) => url.searchParams.get("q") === `Other${t}`,
      () => queryField(page).fill(`Other${t}`),
    );

    expect(stillLoading(), "the search had no answer yet").toBe(true);
    await click(link);
    await expect(page).toHaveURL((url) => url.pathname === href);
    await arrived();
    await expect(page).toHaveURL((url) => url.pathname === href);
    await page.goBack();

    await expectSearched(page, `Other${t}`, `Other${t}`, `Followed${t}`);
  });

  test("Confirm a Ctrl-click right after typing on the Search page opens the result elsewhere and the search still runs", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "Phones have no Ctrl-click.");
    const { t, found, profile } = await onResults(context, page);
    await ready(page, queryField(page));
    const box = (await found.boundingBox())!;
    const opened = context.waitForEvent("page");

    await page.keyboard.down("ControlOrMeta");
    await typeThen(page, queryField(page), `zz ${t}`, () =>
      page.mouse.click(box.x + box.width / 2, box.y + box.height / 2),
    );
    await page.keyboard.up("ControlOrMeta");

    const other = await opened;
    await expect(other).toHaveURL((url) => url.pathname === profile);
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/search" && url.searchParams.get("q") === `zz ${t}`,
    );
    await other.close();
  });

  test("Confirm Back right after typing on the Search page goes back and stays there", async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), "Back works the same at any width.");
    await signIn(context, SEEDED.plain);
    // The page's clock, to run past the pause without waiting for it.
    await page.clock.install();
    await page.goto("/notifications");
    // Opened from the search window, so Back changes the page without loading
    // it afresh.
    await (await openSearch(page)).fill("dues");
    await click(result(page, /See all results/));
    await expect(page).toHaveURL(/\/search\?/);
    await ready(page, queryField(page));

    await typeAndBack(queryField(page), "members");

    await expect(page).toHaveURL(/\/notifications$/);
    await page.clock.runFor(2_000);
    await expect(page).toHaveURL(/\/notifications$/);
  });
});
