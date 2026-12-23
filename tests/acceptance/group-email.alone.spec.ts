import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officerWith, query } from "./officer-table-helpers";
import { tag } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

// How the Group email page's Sent list loads more. The list is the whole
// chapter's, so these counts are only known with nothing else running: each test
// empties it, plants its own, and takes them away again.
//
// The list shows 50 emails to start. Phones and tablets, where it's rows, add 50
// more with "Show 50 more", kept in the address as ?show=100. Desktop pages the
// table: "Rows per page" (25, 50 or 100), "1–50 of 120", "Previous" and "Next",
// kept as ?page=2 and ?size=25. A phone given ?page=3 still shows from the newest
// email, and a page past the last shows the last.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const pad = (i: number) => String(i).padStart(3, "0");

const clearSent = () => query("delete from group_emails");

/** Sent emails, a minute apart: "Mail 000" is the oldest. */
async function plant(sentBy: string, t: string, count: number) {
  await clearSent();
  await query(
    `insert into group_emails
       (id, sent_by_member_id, subject, body, recipient_count, skipped_bounced, sent_at)
     select gen_random_uuid(), $1::uuid,
       'Mail ' || lpad(i::text, 3, '0') || ' ' || $2::text, '<p>Hi</p>', 1, 0,
       now() - interval '1 day' + i * interval '1 minute'
     from generate_series(0, $3::int - 1) i`,
    [sentBy, t, count],
  );
}

test.afterEach(async () => {
  await clearSent();
});

async function open(page: Page, path: string, count: number) {
  const t = tag();
  const officer = await officerWith("email-a-group");
  await plant(officer.id, t, count);
  await signIn(page.context(), officer.email);
  await page.goto(path);
  const links = main(page).getByRole("link", {
    name: new RegExp(`Mail \\d{3} ${t}`),
  });
  const mail = (i: number) => main(page).getByText(`Mail ${pad(i)} ${t}`);
  return { t, links, mail };
}

/** The box's heading with its counter. */
const sentHeading = (page: Page) =>
  main(page).getByRole("heading", { name: "Sent", exact: true }).locator("..");

const said = (page: Page, text: string) =>
  main(page).getByText(text, { exact: true });

const param = (page: Page, name: string) =>
  new URL(page.url()).searchParams.get(name);

test("Confirm a phone's and a tablet's Sent list shows 50 emails, then Show 50 more and Show the last add the rest, counting every email sent", async ({
  page,
}, testInfo) => {
  if (!isPhone(page)) await page.setViewportSize({ width: 768, height: 900 });
  const { t, links, mail } = await open(page, "/group-email", 120);

  await expect(links).toHaveCount(50);
  await expect(sentHeading(page)).toContainText("120");
  await expect(said(page, "50 of 120")).toBeVisible();
  await expect(page.getByText("Rows per page")).toBeHidden();
  // The page holds only what it shows: the 51st newest isn't sent to it.
  expect(await page.content()).not.toContain(`Mail 069 ${t}`);

  await click(page.getByRole("button", { name: "Show 50 more" }));
  await expect(links).toHaveCount(100);
  await expect(said(page, "100 of 120")).toBeVisible();
  await expect(
    page.getByText("Showing 100 of 120.", { exact: true }),
  ).toBeAttached();
  await expect(
    main(page).getByRole("link", { name: new RegExp(`Mail 069 ${t}`) }),
  ).toBeFocused();
  await expect(sentHeading(page)).toContainText("120");
  expect(param(page, "show")).toBe("100");
  await shot(page, testInfo, "group-email-showing-100");

  await page.reload();
  await expect(links).toHaveCount(100);
  await click(mail(69));
  await expect(
    page.getByRole("heading", { name: `Mail 069 ${t}`, level: 1 }),
  ).toBeVisible();
  await page.goBack();
  await expect(links).toHaveCount(100);

  await click(page.getByRole("button", { name: "Show the last 20" }));
  await expect(links).toHaveCount(120);
  await expect(said(page, "That's all 120.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
});

test("Confirm a desktop's Sent table pages through the emails with 25, 50 or 100 rows per page, counting every email sent", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones show more instead of paging.");
  const { t, links, mail } = await open(page, "/group-email", 120);
  const size = main(page).getByRole("combobox", { name: "Rows per page" });
  const previous = main(page).getByRole("button", {
    name: "Previous",
    exact: true,
  });
  const next = main(page).getByRole("button", { name: "Next", exact: true });

  await expect(links).toHaveCount(50);
  await expect(said(page, "1–50 of 120")).toBeVisible();
  await expect(sentHeading(page)).toContainText("120");
  await expect(previous).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
  expect(
    (await size.locator("option").allInnerTexts()).map((o) => o.trim()),
  ).toEqual(["25", "50", "100"]);
  expect(await page.content()).not.toContain(`Mail 069 ${t}`);

  await click(next);
  await expect(said(page, "51–100 of 120")).toBeVisible();
  await expect(mail(69)).toBeVisible();
  await expect(mail(119)).toHaveCount(0);
  await expect(sentHeading(page)).toContainText("120");
  expect(param(page, "page")).toBe("2");
  await page.reload();
  await expect(said(page, "51–100 of 120")).toBeVisible();
  await shot(page, testInfo, "group-email-page-2");

  await size.selectOption("25");
  await expect(said(page, "1–25 of 120")).toBeVisible();
  await expect(links).toHaveCount(25);
  expect(param(page, "size")).toBe("25");
});

test("Confirm a Sent list of 50 emails or fewer has nothing under it for more or for pages", async ({
  page,
}) => {
  const { links } = await open(page, "/group-email", 50);
  const nothing = async () => {
    await expect(links).toHaveCount(50);
    await expect(
      main(page)
        .getByText(/That's all|of 50\b|Rows per page/)
        .filter({ visible: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^(Show .*|Previous|Next)$/ }),
    ).toHaveCount(0);
  };
  await nothing();
  if (!isPhone(page)) {
    await page.setViewportSize({ width: 768, height: 900 });
    await nothing();
  }
});

test("Confirm a Sent list address with page numbers that make no sense shows the first 50", async ({
  page,
}) => {
  const { links, mail } = await open(
    page,
    "/group-email?page=abc&size=7&show=-50",
    60,
  );
  await expect(links).toHaveCount(50);
  await expect(mail(59)).toBeVisible();
  await expect(
    said(page, isPhone(page) ? "50 of 60" : "1–50 of 60"),
  ).toBeVisible();
});

test("Confirm a Sent list address for a later page shows a phone everything from the newest email, and says how many that is", async ({
  page,
}) => {
  test.skip(!isPhone(page), "The address of a later page on a phone.");
  const { links, mail } = await open(page, "/group-email?page=3", 120);

  await expect.poll(() => links.count()).toBeGreaterThanOrEqual(100);
  await expect(mail(119)).toBeVisible();
  await expect(links.first()).toContainText("Mail 119");
  const shown = await links.count();
  const all = said(page, "That's all 120.");
  if (shown === 120) {
    await expect(all).toBeVisible();
  } else {
    await expect(said(page, `${shown} of 120`)).toBeVisible();
    await expect(all).toHaveCount(0);
  }
});

test("Confirm a Sent list address past the last page shows a desktop the last page", async ({
  page,
}) => {
  test.skip(isPhone(page), "Phones don't page.");
  const { links, mail } = await open(page, "/group-email?page=9", 120);

  await expect(said(page, "101–120 of 120")).toBeVisible();
  await expect(links).toHaveCount(20);
  await expect(mail(0)).toBeVisible();
  await expect(
    main(page).getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();
  await expect(
    main(page).getByRole("button", { name: "Previous", exact: true }),
  ).toBeEnabled();
});
