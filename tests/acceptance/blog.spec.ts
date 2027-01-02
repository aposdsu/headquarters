// Acceptance tests for the chapter blog's screens: writing, drafts and history,
// approval, the feed, post and author pages, likes, comments and sharing. The
// server's rules are in blog.test.ts and blog-public.test.ts; what changes the
// whole blog (featuring, categories, the chapter website box) is in
// blog.alone.spec.ts.
import { eq, like } from "drizzle-orm";
import { draftKey } from "../../lib/drafts.ts";
import { createAccount } from "../../server/accounts.ts";
import { appName, getChapterSettings } from "../../server/chapter-settings.ts";
import { getDb } from "../../server/db/index.ts";
import {
  blogPosts,
  grants,
  members,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import { focusRings, reachByKeyboard } from "./focus-ring-helpers";
import {
  expectGone,
  expectNotOnScreen,
  signInHeading,
  signOut,
  storedInBrowser,
  WAYS,
} from "./sign-out-helpers";
import {
  chooseImage,
  makePhoto,
  openAs,
  pickDate,
  daysAhead,
  uploads,
  dimensions,
} from "./announcements-helpers";
import { clickReady } from "./events-calendar-helpers";
import { choice, openSearch, result } from "./search-helpers";
import {
  MAIN,
  button,
  categoryId,
  expectSaved,
  fromMore,
  item,
  makePublisher,
  makeWriter,
  openFeed,
  pickCategory,
  postField,
  saveLine,
  searchPosts,
  seedPost,
  tab,
  tag,
  titleField,
  titleLink,
} from "./blog-helpers";
import { watchLoads } from "./load-helpers";
import { deleteAccountByOfficer, withSwitches } from "./delete-account-helpers";
import { THIS_TERM } from "./roster-helpers";

needsDatabase();

// These run at one width, the phone's, since that's what most members use: what
// they check is saved, counted, shown or refused the same on any screen. Where
// one presses something drawn differently on a wider screen, it names the case
// that presses it at both.
const SAME_AT_ANY_WIDTH = "What this checks is the same at every width.";

test("Confirm a member without any permission opens Blog from the menu, writes a post and submits it, and it waits in their drafts", async ({
  context,
  page,
}, testInfo) => {
  const writer = await makeWriter();
  const title = `Beach cleanup ${tag()}`;
  await signIn(context, writer.email);
  await page.goto("/");
  const menu = await openMenu(page);
  await click(menu.getByRole("link", { name: "Blog", exact: true }));
  await expect(page.getByRole("heading", { name: "Blog" })).toBeVisible();
  await expect(tab(page, "Feed")).toBeVisible();
  await expect(tab(page, /Your drafts/)).toBeVisible();
  await expect(
    page.getByRole("tab", { name: /Waiting for approval/ }),
  ).toHaveCount(0);

  await click(
    page
      .getByRole("link", { name: "New post" })
      .or(page.getByRole("button", { name: "New post" }))
      .first(),
  );
  await expect(page.getByRole("heading", { name: "New post" })).toBeVisible();
  await expect(button(page, "Publish")).toHaveCount(0);
  await titleField(page).fill(title);
  await pickCategory(page, "Recap");
  await postField(page).fill("We picked up litter at Mission Bay.");
  await click(button(page, "Submit for approval"));
  await expect(page.getByText("Sent for approval.")).toBeVisible();
  await expect(item(page, title)).toContainText("Waiting for approval");
  await shot(page, testInfo, "submitted-draft");
});

test("Confirm the editor has its fields in order, starts Members only, asks for what's missing and offers no more than two categories", async ({
  context,
  page,
}, testInfo) => {
  const writer = await makeWriter();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  for (const label of [
    "Title",
    "Cover image",
    "Categories",
    "Tags",
    "Post",
    "Excerpt (Optional)",
    "Visibility",
  ]) {
    await expect(
      MAIN(page).getByText(label, { exact: true }).first(),
      label,
    ).toBeVisible();
  }
  await expect(MAIN(page).getByText("Members only").first()).toBeVisible();
  await expect(page.getByText("For the chapter website")).toHaveCount(0);
  await expect(page.getByText("Cover description")).toHaveCount(0);

  await click(button(page, "Submit for approval"));
  for (const message of [
    "Give the post a title.",
    "Choose at least one category.",
    "Write the post.",
  ]) {
    await expect(page.getByText(message).first()).toBeVisible();
  }

  await click(button(page, /Choose categories/));
  await click(page.getByRole("checkbox", { name: "Recap" }));
  await click(page.getByRole("checkbox", { name: "Service" }));
  await expect(
    page.getByRole("checkbox", { name: "Fellowship" }),
  ).toBeDisabled();
  await expect(page.getByText("You can choose two.")).toBeVisible();
  await shot(page, testInfo, "editor");
});

test("Confirm a cover is cropped to 16:9, saved at 1600 by 900 and needs a description", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const writer = await makeWriter();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  const sent = uploads(page);
  await chooseImage(page, await makePhoto(browser, 3000, 2000, "beach.jpg"));
  const crop = page.getByRole("dialog", { name: "Crop the cover" });
  await expect(crop).toBeVisible();
  await click(crop.getByRole("button", { name: "Save cover" }));
  await expect(crop).toBeHidden();
  await expect(page.getByLabel("Cover description")).toBeVisible();
  await expect.poll(() => sent.keys.length).toBeGreaterThan(0);
  const [file] = (await sent.read()).slice(-1);
  expect(await dimensions(browser, file!.bytes, file!.type)).toEqual({
    width: 1600,
    height: 900,
  });

  await titleField(page).fill(`Cover ${tag()}`);
  await click(button(page, "Submit for approval"));
  // The message under the field; the summary at the top repeats it in a link.
  await expect(
    page.getByText("Describe the cover for members who use a screen reader.", {
      exact: true,
    }),
  ).toBeVisible();
  await shot(page, testInfo, "cover");
});

test("Confirm a draft saves by itself after a pause and on leaving, with no question about leaving, and Delete draft removes it for good", async ({
  context,
  page,
}, testInfo) => {
  const writer = await makeWriter();
  const title = `Autosaved ${tag()}`;
  let asked = 0;
  page.on("dialog", async (d) => {
    asked += 1;
    await d.accept();
  });
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  await titleField(page).fill(title);
  await expectSaved(page);
  await shot(page, testInfo, "saved-line");

  await titleField(page).fill(`${title} again`);
  await page.goto("/blog");
  // Nothing waits for the save sent on leaving, so the drafts can be read
  // before it lands.
  await expect(async () => {
    await page.goto("/blog?tab=drafts");
    await expect(item(page, `${title} again`)).toContainText("Draft", {
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
  expect(asked, "no leave-without-saving question").toBe(0);

  await click(titleLink(page, `${title} again`));
  await click(button(page, "Delete draft…"));
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(confirm.getByText("This can't be undone.")).toBeVisible();
  await click(confirm.getByRole("button", { name: "Delete draft" }));
  await expect(page.getByText("Draft deleted.")).toBeVisible();
  await click(tab(page, /Your drafts/));
  await expect(MAIN(page).getByText(title)).toHaveCount(0);
});

test("Confirm Version history lists each save, Restore swaps the fields back and Undo returns them", async ({
  context,
  page,
}, testInfo) => {
  // History and Restore are used at both widths by the case that types a title
  // after Restore and opens the draft again.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter();
  const t = tag();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  await titleField(page).fill(`First ${t}`);
  await expectSaved(page);
  await titleField(page).fill(`Second ${t}`);
  await expect(page.getByText("Saving…")).toHaveCount(0);
  await page.waitForResponse((r) => r.request().method() === "POST");
  if (isPhone(page)) {
    await click(button(page, /More/));
  }
  await click(
    page
      .getByRole("button", { name: "History" })
      .or(page.getByRole("menuitem", { name: /History/ }))
      .first(),
  );
  const history = page.getByRole("dialog", { name: "Version history" });
  await expect(history.getByText("Current")).toBeVisible();
  await shot(page, testInfo, "version-history");
  await click(history.getByRole("button", { name: "Restore" }).last());
  await expect(page.getByText(/^Restored the version from/)).toBeVisible();
  await expect(titleField(page)).toHaveValue(`First ${t}`);
  await click(button(page, "Undo"));
  await expect(titleField(page)).toHaveValue(`Second ${t}`);
});

test("Confirm a Public post shows For the chapter website, with its address, description and sharing image following their defaults until changed", async ({
  context,
  page,
}, testInfo) => {
  // The bar's Submit button is used at both widths by the member who writes a
  // post and submits it, and the Public option by the case about the tags,
  // address and text focus rings.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter();
  const t = tag();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  await titleField(page).fill(`Spring Social ${t}`);
  await page.getByLabel("Excerpt").fill("A day at the park.");
  await click(page.getByLabel("Visibility"));
  await click(page.getByRole("option", { name: /^Public/ }));
  await expect(page.getByText("For the chapter website")).toBeVisible();
  const address = page.getByLabel("Address");
  const description = page.getByLabel("Description for search and sharing");
  await expect(address).toHaveValue(`spring-social-${t}`);
  await expect(description).toHaveValue("A day at the park.");
  await expect(page.getByText("Sharing image")).toBeVisible();

  await address.fill(`picnic-${t}`);
  await titleField(page).fill(`Summer Social ${t}`);
  await page.getByLabel("Excerpt").fill("A night at the park.");
  await expect(address).toHaveValue(`picnic-${t}`);
  await expect(description).toHaveValue("A night at the park.");
  await address.fill("not a slug!");
  await click(button(page, "Submit for approval"));
  await expect(
    page.getByText("Use letters, numbers and dashes.", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "public-fields");
});

test("Confirm a publisher sends a post back with a required note that shows above the author's editor, then approves it", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const writer = await makeWriter();
  const publisher = await makePublisher();
  const title = `Waiting ${tag()}`;
  const id = await seedPost(writer, title, "submitted");

  await signIn(context, publisher.email);
  await page.goto("/blog");
  await click(tab(page, /Waiting for approval/));
  await click(titleLink(page, title));
  await expect(
    page.getByText(`${writer.name} submitted this for approval on`),
  ).toBeVisible();
  await expect(button(page, "Approve and publish")).toBeVisible();
  await click(button(page, "Send back…"));
  const dialog = page.getByRole("dialog", { name: `Send back ${title}` });
  await click(dialog.getByRole("button", { name: "Send back", exact: true }));
  await expect(dialog.getByText("Enter a note.")).toBeVisible();
  await dialog.getByRole("textbox").fill("Add who drove.");
  await click(dialog.getByRole("button", { name: "Send back", exact: true }));
  await expect(page.getByText(`Sent back to ${writer.name}.`)).toBeVisible();

  const author = await openAs(browser, writer.email, `/blog/${id}/edit`);
  try {
    await expect(author.page.getByText("Add who drove.")).toBeVisible();
    await expect(
      author.page.getByText(`${publisher.name} sent this back on`),
    ).toBeVisible();
    await shot(author.page, testInfo, "sent-back");
    await click(button(author.page, "Submit for approval"));
    await expect(author.page.getByText("Sent for approval.")).toBeVisible();
  } finally {
    await author.context.close();
  }

  await page.goto(`/blog/${id}`);
  await click(button(page, "Approve and publish"));
  await expect(
    page.getByText(`Published. ${writer.name} and members were notified.`),
  ).toBeVisible();
  await expect(button(page, "Approve and publish")).toHaveCount(0);
});

test("Confirm a writer who opens the editor of their post that waits for approval is taken to the post without the page loading a second time", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Where the address leads doesn't depend on width.");
  const writer = await makeWriter();
  const title = `Still waiting ${tag()}`;
  const id = await seedPost(writer, title, "submitted");
  await signIn(context, writer.email);
  const loads = watchLoads(page, "redirects ignored");

  const answer = await page.goto(`/blog/${id}/edit`);
  expect(answer?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`/blog/${id}$`));
  expect(await loads.settled(), "page loads").toBe(1);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(
    page.getByText("We picked up litter at Mission Bay."),
  ).toBeVisible();
  await expect(page.getByText(/Waiting for approval\./)).toBeVisible();
  await expect(titleField(page)).toHaveCount(0);
  await shot(page, testInfo, "waiting-post-from-its-editor");
});

test("Confirm Schedule in the split button takes a date and a quarter-hour, and the post shows as Scheduled in drafts", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const title = `Later ${tag()}`;
  const id = await seedPost(publisher, title, "draft");
  await signIn(context, publisher.email);
  await page.goto(`/blog/${id}/edit`);
  await click(button(page, /^More ways to (post|publish|submit)$/));
  await click(page.getByRole("menuitem", { name: "Schedule…" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Posts at the time you pick.")).toBeVisible();
  await pickDate(page, dialog.getByLabel(/^Date\b/), daysAhead(3));
  await click(dialog.getByLabel("Time", { exact: true }));
  await expect(page.getByRole("option", { name: "9:15 AM" })).toBeVisible();
  await expect(page.getByRole("option", { name: "9:20 AM" })).toHaveCount(0);
  await click(page.getByRole("option", { name: "9:15 AM" }));
  await click(dialog.getByRole("button", { name: "Schedule", exact: true }));
  await expect(dialog).toBeHidden();
  await page.goto("/blog");
  await click(tab(page, /Your drafts/));
  await expect(item(page, title)).toContainText("Scheduled");
  await expect(item(page, title)).toContainText(/Publishes .*9:15 AM/);
  await shot(page, testInfo, "scheduled");
});

test("Confirm feed cards show categories, title, excerpt, author, read time and who can read them, a title shows one focus ring around its card, and a category label filters the feed", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const reader = await makeWriter("Rae");
  const t = tag();
  await seedPost(publisher, `Inside ${t}`, "published", {
    excerpt: "Only for us.",
  });
  await seedPost(publisher, `Outside ${t}`, "published", {
    readers: "public",
    body: `<p>${"word ".repeat(461)}</p>`,
  });
  await signIn(context, reader.email);
  await openFeed(page, t);
  const inside = item(page, `Inside ${t}`);
  for (const words of [
    "Recap",
    "Only for us.",
    publisher.name,
    "1 min read",
    "Members only",
  ]) {
    await expect(inside).toContainText(words);
  }
  await expect(item(page, `Outside ${t}`)).toContainText("3 min read");
  await expect(item(page, `Outside ${t}`)).toContainText("Public");
  await shot(page, testInfo, "feed");

  await reachByKeyboard(page, titleLink(page, `Inside ${t}`));
  await expect.poll(() => focusRings(page)).toEqual(["around it"]);

  await click(inside.getByRole("link", { name: "Recap" }));
  await expect(MAIN(page).getByText(/Category\s*Recap/)).toBeVisible();
  await expect(button(page, "Clear filters")).toBeVisible();
});

test("Confirm the feed shows 20 posts, loads the next as the member scrolls to the last one, with no pages or Show more", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const t = tag();
  for (let i = 0; i < 23; i++) {
    await seedPost(publisher, `Endless ${t} ${i}`, "published");
  }
  await signIn(context, publisher.email);
  await openFeed(page, t);
  const cards = MAIN(page).getByRole("link", { name: new RegExp(`${t} \\d+`) });
  await expect(cards).toHaveCount(20);
  await expect(
    MAIN(page).getByRole("button", { name: /Show more|Next page/ }),
  ).toHaveCount(0);
  await expect
    .poll(async () => {
      // A card can be replaced while it's being scrolled to; look again then.
      await cards
        .last()
        .scrollIntoViewIfNeeded({ timeout: 2_000 })
        .catch(() => {});
      return cards.count();
    })
    .toBe(23);
  // The list just ends: no line under it says so.
  await expect(MAIN(page).getByText("That's every post.")).toHaveCount(0);
  await shot(page, testInfo, "end-of-the-feed");
});

test("Confirm search, Filter and Sort narrow and reorder the feed, with a chip per filter and Clear filters", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const t = tag();
  await seedPost(publisher, `Older ${t}`, "published", { readers: "public" });
  await seedPost(publisher, `Newer ${t}`, "published");
  await signIn(context, publisher.email);
  await openFeed(page, t);
  const titles = MAIN(page).getByRole("link", {
    name: new RegExp(`^(Older|Newer) ${t}$`),
  });
  await expect(titles).toHaveText([`Newer ${t}`, `Older ${t}`]);

  await click(button(page, /^Sort/));
  await click(
    page
      .getByRole("menuitemradio", { name: "Oldest" })
      .or(page.getByRole("radio", { name: "Oldest" })),
  );
  await expect(titles).toHaveText([`Older ${t}`, `Newer ${t}`]);

  await click(button(page, /^Filter/));
  for (const name of ["Category", "Author", "Visibility", "Date"]) {
    await expect(page.getByLabel(name, { exact: true })).toBeVisible();
  }
  await expect(page.getByLabel("Month", { exact: true })).toHaveCount(
    isPhone(page) ? 1 : 0,
  );
  await click(page.getByLabel("Visibility", { exact: true }));
  await click(page.getByRole("option", { name: "Public", exact: true }));
  if (isPhone(page)) await click(button(page, /^Show \d+ posts?$/));
  else await page.keyboard.press("Escape");
  await expect(titles).toHaveText([`Older ${t}`]);
  await expect(MAIN(page).getByText(/Visibility\s*Public/)).toBeVisible();
  await shot(page, testInfo, "filtered");
  await click(button(page, "Clear filters"));
  await expect(titles).toHaveCount(2);

  await searchPosts(page).fill(`nothing-${tag()}`);
  await expect(page.getByText(/^No posts match/)).toBeVisible();
  await expect(button(page, "Clear search")).toBeVisible();
});

test("Confirm on desktop the Archive box lists each month with its count and choosing one filters the feed", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have the Month field in Filter instead.");
  const publisher = await makePublisher();
  await seedPost(publisher, `Archived ${tag()}`, "published");
  await signIn(context, publisher.email);
  await page.goto("/blog");
  const month = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date());
  await expect(MAIN(page).getByText("Archive", { exact: true })).toBeVisible();
  const link = MAIN(page).getByRole("link", {
    name: new RegExp(`^${month}\\s*\\d+`),
  });
  await click(link);
  await expect(
    MAIN(page).getByText(new RegExp(`Month\\s*${month}`)),
  ).toBeVisible();
  await shot(page, testInfo, "archive");
});

test("Confirm an author's name opens their page with their post count, when they joined and their published posts only", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const t = tag();
  await seedPost(publisher, `By them ${t}`, "published");
  await seedPost(publisher, `Unfinished ${t}`, "draft");
  const reader = await makeWriter("Rae");
  await signIn(context, reader.email);
  await openFeed(page, t);
  await click(titleLink(page, `By them ${t}`));
  // The feed's card links the author too, so wait for the post's own page.
  await expect(page).toHaveURL(/\/blog\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: `By them ${t}`, level: 1 }),
  ).toBeVisible();
  await click(MAIN(page).getByRole("link", { name: publisher.name }).first());
  await expect(page).toHaveURL(new RegExp(`/blog/authors/${publisher.id}`));
  await expect(
    page.getByRole("heading", { name: publisher.name }),
  ).toBeVisible();
  await expect(
    MAIN(page).getByText(/1 post · Member since (Fall|Spring) \d{4}/),
  ).toBeVisible();
  await expect(titleLink(page, `By them ${t}`)).toBeVisible();
  await expect(MAIN(page).getByText(`Unfinished ${t}`)).toHaveCount(0);
  await shot(page, testInfo, "author");
});

test("Confirm a post page shows its byline, tags, previous and next posts and related posts, and a tag filters the Blog", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const publisher = await makePublisher();
  const t = tag();
  await seedPost(publisher, `One ${t}`, "published", { tags: [`t${t}`] });
  const id = await seedPost(publisher, `Two ${t}`, "published", {
    tags: [`t${t}`],
  });
  await seedPost(publisher, `Three ${t}`, "published", { tags: [`t${t}`] });
  await signIn(context, publisher.email);
  await page.goto(`/blog/${id}`);
  await expect(page.getByRole("heading", { name: `Two ${t}` })).toBeVisible();
  await expect(MAIN(page).getByText("1 min read").first()).toBeVisible();
  await expect(MAIN(page).getByText("Previous post")).toBeVisible();
  await expect(MAIN(page).getByText("Next post")).toBeVisible();
  await expect(
    MAIN(page)
      .getByRole("link", { name: new RegExp(`One ${t}`) })
      .first(),
  ).toBeVisible();
  await expect(MAIN(page).getByText("Related posts")).toBeVisible();
  await expect(MAIN(page).getByText(/· Edited/)).toHaveCount(0);
  await shot(page, testInfo, "post-page");
  await click(MAIN(page).getByRole("link", { name: `#t${t}` }));
  await expect(MAIN(page).getByText(new RegExp(`Tag\\s*t${t}`))).toBeVisible();
});

test("Confirm a member likes a post, comments and replies, and only the comment's writer, the author and publishers can delete it", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const publisher = await makePublisher();
  const id = await seedPost(publisher, `Talk ${tag()}`, "published");
  const reader = await makeWriter("Rae");
  const other = await makeWriter("Sam");
  await signIn(context, reader.email);
  await page.goto(`/blog/${id}`);
  await expect(page.getByText("No comments.")).toBeVisible();
  const like = button(page, /^Like/);
  await click(like);
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expect(like).toContainText("1");
  await page.getByLabel("Add a comment").fill("Great day.");
  await click(button(page, "Comment"));
  await expect(item(page, "Great day.")).toBeVisible();
  await click(button(page, "Reply"));
  await page.keyboard.type("Agreed.");
  await page.keyboard.press("Tab");
  await click(
    MAIN(page)
      .getByRole("button", { name: /^(Reply|Comment)$/ })
      .last(),
  );
  await expect(MAIN(page).getByText("Agreed.")).toBeVisible();
  await shot(page, testInfo, "comments");

  const second = await openAs(browser, other.email, `/blog/${id}`);
  try {
    await expect(second.page.getByText("Great day.")).toBeVisible();
    await expect(
      second.page.getByRole("button", { name: /More.*comment|comment.*More/i }),
    ).toHaveCount(0);
    await expect(
      second.page.getByRole("button", { name: "More for this post" }),
    ).toHaveCount(0);
  } finally {
    await second.context.close();
  }
});

test("Confirm Share copies the link on tablet and desktop and opens the phone's share sheet on phones", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const id = await seedPost(publisher, `Share ${tag()}`, "published");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", {
      value: async (data: { url?: string }) => {
        (window as unknown as { shared?: string }).shared = data.url;
      },
    });
  });
  await signIn(context, publisher.email);
  await page.goto(`/blog/${id}`);
  await click(button(page, "Share"));
  if (isPhone(page)) {
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { shared?: string }).shared),
      )
      .toContain(`/blog/${id}`);
  } else {
    await click(page.getByRole("menuitem", { name: "Copy link" }));
    await expect(page.getByText("Link copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      `/blog/${id}`,
    );
  }
  await shot(page, testInfo, "share");
});

test("Confirm the author sees how many members opened a post and others don't", async ({
  context,
  page,
  browser,
}, testInfo) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const publisher = await makePublisher();
  const id = await seedPost(publisher, `Seen ${tag()}`, "published");
  const reader = await makeWriter("Rae");
  await signIn(context, reader.email);
  await page.goto(`/blog/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(MAIN(page).getByText(/\d+ views?/)).toHaveCount(0);
  const author = await openAs(browser, publisher.email, `/blog/${id}`);
  try {
    // The view is recorded once the reader's page is up, so look again until it is.
    await expect
      .poll(async () => {
        await author.page.reload();
        return MAIN(author.page)
          .getByText(/\d+ views?/)
          .first()
          .textContent();
      })
      .toMatch(/[12] views?/);
    await shot(author.page, testInfo, "views");
  } finally {
    await author.context.close();
  }
});

test("Confirm Unpublish returns a post to its author's drafts and Delete removes it, each after confirming", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const t = tag();
  const first = await seedPost(publisher, `Pulled ${t}`, "published");
  const second = await seedPost(publisher, `Removed ${t}`, "published");
  await signIn(context, publisher.email);
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));

  await page.goto(`/blog/${first}`);
  await fromMore(page, "Unpublish…");
  await expect(confirm.getByText(`Unpublish Pulled ${t}?`)).toBeVisible();
  await click(confirm.getByRole("button", { name: "Unpublish", exact: true }));
  await expect(page.getByText(/^Unpublished\. It's in /)).toBeVisible();

  await page.goto(`/blog/${second}`);
  await fromMore(page, "Delete…");
  await expect(confirm.getByText(`Delete Removed ${t}?`)).toBeVisible();
  await click(confirm.getByRole("button", { name: "Delete post" }));
  await expect(page.getByText("Deleted.")).toBeVisible();
  await page.goto(`/blog/${second}`);
  await expect(
    page.getByText("This post doesn't exist or was deleted."),
  ).toBeVisible();
  await click(tab(page, "Back to Blog"));
  await click(tab(page, /Your drafts/));
  await expect(item(page, `Pulled ${t}`)).toBeVisible();
  await shot(page, testInfo, "after-unpublish");
});

test("Confirm Search leaves blog posts out until asked, and another member's draft about budget gives no result, count or matches line", async ({
  context,
  page,
}, testInfo) => {
  const writer = await makeWriter();
  const other = await makeWriter("Sam");
  const word = `budget${tag()}`;
  await seedPost(writer, `Draft ${word}`, "draft");
  await signIn(context, other.email);
  await page.goto("/");
  const field = await openSearch(page);
  await field.fill(word);
  await expect(page.getByText(/^No results for /).first()).toBeVisible();
  await expect(page.getByText(/blog posts? match/)).toHaveCount(0);
  await click(choice(page, "Blog posts"));
  await expect(page.getByText(/^No results for /).first()).toBeVisible();
  await expect(result(page, new RegExp(word))).toHaveCount(0);

  const publisher = await makePublisher();
  await seedPost(publisher, `Live ${word}`, "published");
  await page.goto("/");
  await (await openSearch(page)).fill(word);
  await expect(
    page.getByText("1 blog post matches. Include blog posts"),
  ).toBeVisible();
  await click(choice(page, "Blog posts"));
  await expect(result(page, new RegExp(`Live ${word}`))).toBeVisible();
  await expect(result(page, new RegExp(`Draft ${word}`))).toHaveCount(0);
  await shot(page, testInfo, "search");
});

test("Confirm notification settings offer A blog post is published, off for push and email", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const reader = await makeWriter("Rae");
  await signIn(context, reader.email);
  await page.goto("/settings/notifications");
  await expect(MAIN(page).getByText("A blog post is published")).toBeVisible();
  for (const channel of ["push", "email"]) {
    const control = page.getByRole("switch", {
      name: new RegExp(`A blog post is published.*${channel}`, "i"),
    });
    const box = page.getByRole("checkbox", {
      name: new RegExp(`A blog post is published.*${channel}`, "i"),
    });
    await expect(control.or(box).first()).not.toBeChecked();
  }
  await shot(page, testInfo, "notification-settings");
});

test("Confirm a member without Publish blog posts has no Chapter settings Blog page", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter();
  await signIn(context, writer.email);
  await page.goto("/settings/chapter/blog");
  await expect(page.getByRole("button", { name: "Add category" })).toHaveCount(
    0,
  );
});

test("Confirm a deleted member's post shows Former member with no link, and their author page is gone", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makePublisher();
  const reader = await makeWriter("Rae");
  const id = await seedPost(writer, `Kept ${tag()}`, "published");
  // What deleting the account leaves on the member's record.
  await getDb()
    .update(members)
    .set({ deletedAt: new Date(), accountId: null, email: null })
    .where(eq(members.id, writer.id));

  await signIn(context, reader.email);
  await page.goto(`/blog/${id}`);
  await expect(MAIN(page).getByText("Former member").first()).toBeVisible();
  await expect(MAIN(page).getByText(writer.name)).toHaveCount(0);
  await expect(
    MAIN(page).getByRole("link", { name: "Former member" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "former-member");
  await page.goto(`/blog/authors/${writer.id}`);
  await expect(page.getByText("This author's page is gone")).toBeVisible();
  await expect(page.getByText(writer.name)).toHaveCount(0);
});

test("Confirm after a published post's author deletes their account, another member's notification names them as Former member", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makePublisher();
  const reader = await makeWriter("Rae");
  const title = `Told ${tag()}`;
  // Publishing tells everyone who has the Blog at that moment.
  await withSwitches(() => seedPost(writer, title, "published"));

  await signIn(context, reader.email);
  await page.goto("/notifications");
  const notice = MAIN(page).getByRole("listitem").filter({ hasText: title });
  await expect(notice).toContainText(
    `New blog post: ${title} by ${writer.name}.`,
  );

  await deleteAccountByOfficer(writer.id);
  await page.reload();

  await expect(notice).toContainText(
    `New blog post: ${title} by Former member.`,
  );
  await expect(page.getByText(writer.name)).toHaveCount(0);
  await shot(page, testInfo, "former-member-notification");
});

test("Confirm Waiting for approval lists the oldest submission first", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter();
  const publisher = await makePublisher();
  const t = tag();
  await seedPost(writer, `Waited longest ${t}`, "submitted");
  await seedPost(writer, `Just sent ${t}`, "submitted");
  await signIn(context, publisher.email);
  await page.goto("/blog");
  await click(tab(page, /Waiting for approval/));
  await expect(
    MAIN(page).getByRole("link", { name: new RegExp(t) }),
  ).toHaveText([
    new RegExp(`Waited longest ${t}`),
    new RegExp(`Just sent ${t}`),
  ]);
});

test("Confirm Tags turns words into lower-case chips and suggests tags already used, and the editor's tags, address and text each show one focus ring", async ({
  context,
  page,
}) => {
  const writer = await makeWriter();
  const used = `used${tag()}`;
  const publisher = await makePublisher();
  await seedPost(publisher, `Tagged ${tag()}`, "published", { tags: [used] });
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  const tags = page.getByLabel("Tags", { exact: true });
  await tags.fill("Mission-Bay");
  await tags.press("Enter");
  await expect(MAIN(page).getByText("mission-bay")).toBeVisible();

  const oneRing = (where: "its own" | "around it", on: string) =>
    expect.poll(() => focusRings(page), { message: on }).toEqual([where]);
  // The field's box draws the ring for the text box; a chip draws its own.
  await tags.focus();
  await oneRing("around it", "the tags text box");
  await reachByKeyboard(
    page,
    page.getByRole("button", { name: "Remove tag mission-bay" }),
  );
  await oneRing("its own", "a tag's chip");

  await click(page.getByLabel("Visibility"));
  await click(page.getByRole("option", { name: /^Public/ }));
  await page.getByLabel("Address").focus();
  await oneRing("around it", "the address");
  await postField(page).focus();
  await oneRing("around it", "the post's text");

  await tags.fill(used.slice(0, 6));
  await expect(page.getByRole("option", { name: used })).toBeVisible();
});

test("Confirm removing a tag by keyboard moves the focus to the Tags text field, and a click or tap doesn't", async ({
  context,
  page,
}) => {
  const writer = await makeWriter();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  const tags = page.getByLabel("Tags", { exact: true });
  const chip = (name: string) =>
    page.getByRole("button", { name: `Remove tag ${name}` });
  for (const name of ["one", "two", "three"]) {
    await tags.fill(name);
    await tags.press("Enter");
  }

  for (const [name, key] of [
    ["one", "Enter"],
    ["two", "Space"],
  ] as const) {
    await reachByKeyboard(page, chip(name));
    await page.keyboard.press(key);
    await expect(chip(name)).toHaveCount(0);
    await expect(tags).toBeFocused();
  }

  // A phone's keyboard would open by itself if the field took the focus.
  await titleField(page).focus();
  if (isPhone(page)) await chip("three").tap();
  else await click(chip("three"));
  await expect(chip("three")).toHaveCount(0);
  await expect(tags).not.toBeFocused();
});

test("Confirm the eighth tag leaves the Tags field read-only with the focus still in it, and Backspace removes the last tag so it takes text again", async ({
  context,
  page,
}) => {
  const writer = await makeWriter();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  const tags = page.getByLabel("Tags", { exact: true });
  const chips = page.getByRole("button", { name: /^Remove tag / });
  for (let n = 1; n <= 8; n++) {
    await tags.fill(`tag${n}`);
    await tags.press("Enter");
  }
  await expect(chips).toHaveCount(8);

  // Read-only, not disabled, which would drop the focus.
  await expect(tags).not.toBeEditable();
  await expect(tags).toBeEnabled();
  await expect(tags).toBeFocused();
  await page.keyboard.type("more,");
  await page.keyboard.press("Enter");
  await expect(tags).toHaveValue("");
  await expect(chips).toHaveCount(8);

  await page.keyboard.press("Backspace");
  await expect(chips).toHaveCount(7);
  await expect(
    page.getByRole("button", { name: "Remove tag tag8" }),
  ).toHaveCount(0);
  await expect(tags).toBeEditable();
  await expect(tags).toBeFocused();
  await page.keyboard.type("last");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Remove tag last" }),
  ).toBeVisible();
});

test("Confirm a published post that was changed says Edited in its byline", async ({
  context,
  page,
}) => {
  // The bar's publish button is used at both widths by the case about an
  // image's description and caption.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const publisher = await makePublisher();
  const id = await seedPost(publisher, `Changed ${tag()}`, "published");
  await signIn(context, publisher.email);
  await page.goto(`/blog/${id}/edit`);
  await titleField(page).fill(`Changed again ${tag()}`);
  await click(button(page, "Publish changes"));
  await expect(
    MAIN(page).getByText(/· Edited [A-Z][a-z]{2} \d+/),
  ).toBeVisible();
});

test("Confirm an image's description and caption stay the words typed, in the editor through undo and redo and on the published post", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const publisher = await makePublisher();
  const title = `Plain words ${tag()}`;
  const before = "Before the photo.";
  const description = `"><img src=x onerror=alert(1)> Tom's "A & B" <b>`;
  const caption = `<script>alert("2")</script> Sam's "dunes" & <surf>`;
  let alerts = 0;
  page.on("dialog", async (d) => {
    alerts += 1;
    await d.dismiss();
  });
  await signIn(context, publisher.email);
  await page.goto("/blog/new");
  await clickReady(postField(page));
  await titleField(page).fill(title);
  await pickCategory(page, "Recap");
  await click(postField(page));
  await postField(page).pressSequentially(before);

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    clickReady(
      page
        .getByRole("toolbar", { name: "Post formatting" })
        .getByRole("button", { name: "Image", exact: true }),
    ),
  ]);
  await chooser.setFiles(await makePhoto(browser, 800, 600, "dunes.jpg"));
  await page
    .getByRole("textbox", { name: /^Image description/ })
    .fill(description);
  await page.getByRole("textbox", { name: /^Caption/ }).fill(caption);
  await click(button(page, "Add image"));

  const images = postField(page).locator("img");
  const onlyTheTypedImage = async () => {
    await expect(images).toHaveCount(1);
    await expect(images).toHaveAttribute("alt", description);
    await expect(images).toHaveAttribute("data-caption", caption);
    await expect(postField(page).locator("script")).toHaveCount(0);
  };
  await onlyTheTypedImage();
  await shot(page, testInfo, "image-words-editor");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(images).toHaveCount(0);
  await expect(postField(page)).toContainText(before);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await onlyTheTypedImage();

  await click(button(page, "Publish"));
  await expect(page).toHaveURL(/\/blog\/[0-9a-f-]{36}$/);
  const figure = MAIN(page).getByRole("figure");
  await expect(figure).toHaveCount(1);
  await expect(figure.locator("img")).toHaveCount(1);
  await expect(figure.locator("img")).toHaveAttribute("alt", description);
  await expect(figure.locator("figcaption")).toHaveText(caption);
  await expect(MAIN(page).locator('img[src="x"]')).toHaveCount(0);
  expect(alerts, "nothing typed ran as HTML").toBe(0);
  await shot(page, testInfo, "image-words-post");
});

// Why a picked file can't be an image in a post.
const NOT_AN_IMAGE = {
  other: "The app can't use this kind of file. Choose a PNG or JPG.",
  video: "The app can't use videos. Choose a PNG or JPG.",
};

const PNG_PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("Confirm a PDF, a video or a broken image picked as a post's image is refused at once, with no box for its description, nothing uploaded and the text and cursor as they were, while a PNG opens the box", async ({
  context,
  page,
}, testInfo) => {
  const writer = await makeWriter();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  await clickReady(postField(page));
  await postField(page).pressSequentially("Before after");
  // The cursor goes between the two words.
  for (let i = 0; i < "after".length; i++) {
    await page.keyboard.press("ArrowLeft");
  }
  const pick = async (name: string, mimeType: string, buffer: Buffer) => {
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      clickReady(
        page
          .getByRole("toolbar", { name: "Post formatting" })
          .getByRole("button", { name: "Image", exact: true }),
      ),
    ]);
    await chooser.setFiles({ name, mimeType, buffer });
  };
  const box = page.getByRole("textbox", { name: /^Image description/ });

  await pick("flyer.pdf", "application/pdf", Buffer.from("%PDF-1.4"));
  await expect(page.getByText(NOT_AN_IMAGE.other).first()).toBeVisible();
  await expect(box).toHaveCount(0);
  await shot(page, testInfo, "post-image-refused");

  await pick("clip.mp4", "video/mp4", Buffer.from("Not a picture."));
  await expect(page.getByText(NOT_AN_IMAGE.video).first()).toBeVisible();
  await expect(box).toHaveCount(0);

  // Named and typed as a picture, but the browser can't open it. An error
  // toast stays until it's dismissed, so this is a second one in the PDF's words.
  await pick("broken.jpg", "image/jpeg", Buffer.from("Not a picture."));
  await expect(page.getByText(NOT_AN_IMAGE.other)).toHaveCount(2);
  await expect(box).toHaveCount(0);

  await page.keyboard.type("new ");
  await expect(postField(page)).toHaveText("Before new after");
  await expect(postField(page).locator("img")).toHaveCount(0);
  const { rows } = await getDb().$client.query(
    "select id from stored_files where uploaded_by = $1",
    [writer.id],
  );
  expect(rows).toEqual([]);

  await pick("dot.png", "image/png", Buffer.from(PNG_PIXEL, "base64"));
  await expect(box).toBeVisible();
});

/** The next save the server takes that carries these words. */
const takenSave = (page: Page, words: string) =>
  page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/blog/draft") &&
      r.ok() &&
      (r.request().postData() ?? "").includes(words),
    { timeout: 25_000 },
  );

test.describe("leaving the editor while its last save is still on the way", () => {
  // The save is held at the network, which a service worker would hide.
  test.use({ serviceWorkers: "block" });

  test("Confirm leaving the editor through HQ's links, Your drafts shows the new title once the last save is answered, without a reload", async ({
    context,
    page,
  }, testInfo) => {
    const writer = await makeWriter();
    const before = `Left behind ${tag()}`;
    const after = `${before} again`;
    await signIn(context, writer.email);
    await page.goto("/blog/new");
    await titleField(page).fill(before);
    await expectSaved(page);

    let held = 0;
    let letThrough = () => {};
    const released = new Promise<void>((resolve) => (letThrough = resolve));
    await page.route("**/api/blog/draft", async (route) => {
      held += 1;
      await released;
      await route.continue();
    });
    await titleField(page).fill(after);
    // The sidebar's link on a desktop, the top bar's back link on a phone.
    await click(
      page
        .getByRole("link", { name: "Blog", exact: true })
        .filter({ visible: true })
        .first(),
    );
    await click(tab(page, /Your drafts/));
    // A draft's whole row is one link, so its name holds more than the title,
    // and the old title is the start of the new one.
    const draft = (name: string) => MAIN(page).getByRole("link", { name });
    await expect(draft(before)).toBeVisible();
    await expect(draft(after)).toHaveCount(0);
    expect(held, "the save sent on leaving is being held").toBeGreaterThan(0);
    // A reload from here on would lose this mark.
    await page.evaluate(() => Object.assign(window, { stayed: true }));

    letThrough();
    await expect(draft(after)).toBeVisible();
    expect(await page.evaluate(() => "stayed" in window)).toBe(true);
    await shot(page, testInfo, "drafts-after-leaving");
  });

  test("Confirm a save that fails as the writer leaves the editor counts as unsaved, and HQ sends the words again when they come back", async ({
    context,
    page,
  }, testInfo) => {
    const writer = await makeWriter();
    const before = `Not yet saved ${tag()}`;
    const after = `${before} again`;
    await signIn(context, writer.email);
    await page.clock.install();
    await page.goto("/blog/new");
    await titleField(page).fill(before);
    await expectSaved(page);

    let failing = true;
    let refused = 0;
    await page.route("**/api/blog/draft", async (route) => {
      if (!failing) return route.continue();
      await route.fulfill({ status: 503, body: "" });
      refused += 1;
    });
    // With the page's clock stopped, the save after a pause can't come due, so
    // the save that fails is the one sent on leaving.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
    await titleField(page).fill(after);
    expect(refused, "nothing is sent before leaving").toBe(0);
    await click(
      page
        .getByRole("link", { name: "Blog", exact: true })
        .filter({ visible: true })
        .first(),
    );
    // Moving between pages needs a little time to pass, but never as much as
    // the two-second pause: at most 33 steps of 50 milliseconds.
    await expect
      .poll(
        async () => {
          await page.clock.runFor(50);
          return refused;
        },
        { intervals: [250], timeout: 8_000 },
      )
      .toBe(1);
    await expect(titleField(page)).toBeHidden();
    await page.clock.resume();

    await page.goBack();
    await expect(titleField(page)).toHaveValue(after);
    await expect(page.getByText("Couldn't save. Trying again.")).toBeVisible();
    await shot(page, testInfo, "save-failed-on-leaving");

    // Waited for here, so that it's HQ trying again that saves them, not the
    // save sent by loading another page.
    const sentAgain = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/blog/draft") &&
        r.ok() &&
        (r.request().postData() ?? "").includes(after),
      { timeout: 25_000 },
    );
    failing = false;
    await sentAgain;
    await expectSaved(page);
    await page.goto("/blog?tab=drafts");
    await expect(MAIN(page).getByRole("link", { name: after })).toBeVisible();
  });

  /** Presses the browser's Back until the address matches. */
  async function backUntil(page: Page, address: RegExp) {
    for (let i = 0; i < 20 && !address.test(page.url()); i++) {
      const from = page.url();
      // Not page.goBack, which checks the page at once: Back restores a list's
      // scroll, with labels under the top bar. The end of the test checks the
      // page from the top.
      await page.evaluate(() => history.back());
      await expect(page).not.toHaveURL(from);
    }
    await expect(page).toHaveURL(address);
  }

  /** What the server has, read in a browser that holds nothing of its own. */
  async function expectServerHas(
    browser: Browser,
    email: string,
    id: string,
    title: string,
    words: string,
  ) {
    const other = await openAs(browser, email, `/blog/${id}/edit`);
    try {
      await expect(titleField(other.page)).toHaveValue(title);
      await expect(postField(other.page)).toHaveText(words);
    } finally {
      await other.context.close();
    }
  }

  // The editor's message that a newer version was saved elsewhere.
  const NEWER =
    /This is a newer version, saved elsewhere\. Yours is in Version history\./;
  // The second line, which only something the member asked for adds.
  const STOPPED =
    /It hasn['’]t been|Your changes haven['’]t been|The time hasn['’]t been|The older version hasn['’]t been/;
  const newerFlash = (page: Page) => MAIN(page).getByText(NEWER);
  const historyDialog = (page: Page) =>
    page.getByRole("dialog", { name: "Version history" });

  /** Whether focus is on the message, or on something that holds only it. */
  const flashFocused = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement;
      return (
        !!el &&
        !["BODY", "MAIN"].includes(el.tagName) &&
        /saved elsewhere/.test(el.textContent ?? "") &&
        !el.querySelector('[role="textbox"]')
      );
    });

  /** Opens Version history from the message: the editor's copy is Current, and
   * what the member wrote is the row under it. */
  async function openVersionHistory(page: Page) {
    await click(button(page, "Version history"));
    const rows = historyDialog(page).getByRole("listitem");
    await expect(rows.nth(0)).toContainText("Current");
    await expect(
      rows.nth(0).getByRole("button", { name: "Restore" }),
    ).toHaveCount(0);
    await expect(
      rows.nth(1).getByRole("button", { name: "Restore" }),
    ).toBeVisible();
    return rows;
  }

  /** Puts the member's own words back, which closes the message. */
  async function restoreOwnWords(page: Page, own: string) {
    await expect(newerFlash(page)).toBeVisible();
    await expect(MAIN(page).getByText(STOPPED)).toHaveCount(0);
    const rows = await openVersionHistory(page);
    await click(rows.nth(1).getByRole("button", { name: "Restore" }));
    await expect(titleField(page)).toHaveValue(own);
    await expect(titleField(page)).toBeFocused();
    await expect(newerFlash(page)).toHaveCount(0);
  }

  test("Confirm Publish from an older copy publishes nothing and says so, and the message stays until Close", async ({
    context,
    page,
    browser,
  }, testInfo) => {
    const publisher = await makePublisher();
    const t = tag();
    const id = await seedPost(publisher, `Ready ${t}`, "draft");
    await signIn(context, publisher.email);
    await page.goto(`/blog/${id}/edit`);
    await clickReady(titleField(page));

    const newer = `Changed elsewhere ${t}`;
    const other = await openAs(browser, publisher.email, `/blog/${id}/edit`);
    try {
      await clickReady(titleField(other.page));
      const savedThere = takenSave(other.page, newer);
      await titleField(other.page).fill(newer);
      await savedThere;
    } finally {
      await other.context.close();
    }

    await titleField(page).fill(`Written here ${t}`);
    await click(button(page, "Publish"));
    await expect(newerFlash(page)).toBeVisible();
    await expect(
      MAIN(page).getByText(/It hasn['’]t been published\./),
    ).toBeVisible();
    await expect.poll(() => flashFocused(page)).toBe(true);
    await expect(titleField(page)).toHaveValue(newer);
    await shot(page, testInfo, "publish-stopped");
    const [post] = await getDb()
      .select({ state: blogPosts.state, title: blogPosts.title })
      .from(blogPosts)
      .where(eq(blogPosts.id, id));
    expect(post).toEqual({ state: "draft", title: newer });

    await openVersionHistory(page);
    await page.keyboard.press("Escape");
    await expect(historyDialog(page)).toBeHidden();
    await expect(button(page, "Version history")).toBeFocused();
    await expect(newerFlash(page)).toBeVisible();

    const taken = takenSave(page, "Typed on.");
    await postField(page).fill("Typed on.");
    await taken;
    await expect(newerFlash(page)).toBeVisible();

    await click(button(page, "Close"));
    await expect(newerFlash(page)).toHaveCount(0);
  });

  test("Confirm reloading just after changing a draft's title keeps the new title, and typing on saves it with the new words", async ({
    context,
    page,
    browser,
  }, testInfo) => {
    const writer = await makeWriter();
    const before = `Reloaded ${tag()}`;
    const after = `${before} again`;
    const words = "We painted the fence.";
    const id = await seedPost(writer, before, "draft");
    await signIn(context, writer.email);
    await page.goto(`/blog/${id}/edit`);
    await clickReady(titleField(page));

    // Every save is held until the editor is back, so the page is read first.
    let held = 0;
    let letThrough = () => {};
    const released = new Promise<void>((resolve) => (letThrough = resolve));
    await page.route("**/api/blog/draft", async (route) => {
      held += 1;
      await released;
      // The page that sent it may be gone, and the request with it.
      await route.continue().catch(() => {});
    });
    await titleField(page).fill(after);
    await page.reload();
    await expect(titleField(page)).toHaveValue(after);
    expect(held, "the save sent on leaving is being held").toBeGreaterThan(0);
    await shot(page, testInfo, "title-after-reload");
    letThrough();

    const taken = takenSave(page, words);
    await clickReady(postField(page));
    await postField(page).fill(words);
    await taken;
    await expectSaved(page);
    await expect(titleField(page)).toHaveValue(after);
    await expectServerHas(browser, writer.email, id, after, words);
  });

  test("Confirm words whose save failed on leaving are there when the draft is opened again from Your drafts, and are saved once saving works", async ({
    context,
    page,
    browser,
  }, testInfo) => {
    const writer = await makeWriter();
    const before = `Kept words ${tag()}`;
    const after = `${before} again`;
    const words = "We walked the dogs.";
    const id = await seedPost(writer, before, "draft");
    await signIn(context, writer.email);
    await page.goto(`/blog/${id}/edit`);
    await clickReady(postField(page));

    let failing = true;
    let refused = 0;
    await page.route("**/api/blog/draft", async (route) => {
      if (!failing) return route.continue();
      await route.fulfill({ status: 503, body: "" });
      refused += 1;
    });
    await titleField(page).fill(after);
    await postField(page).fill(words);
    await throughBlogLink(page);
    await expect.poll(() => refused).toBeGreaterThan(0);

    await click(tab(page, /Your drafts/));
    // The server never got the new title, so the row still has the old one.
    await click(titleLink(page, before));
    await expect(titleField(page)).toHaveValue(after);
    await expect(postField(page)).toHaveText(words);
    await shot(page, testInfo, "words-still-there");

    const taken = takenSave(page, words);
    failing = false;
    await taken;
    await expectServerHas(browser, writer.email, id, after, words);
  });

  test("Confirm a newer save from somewhere else wins over words whose save failed here", async ({
    context,
    page,
    browser,
  }, testInfo) => {
    const writer = await makeWriter();
    const t = tag();
    const id = await seedPost(writer, `Shared ${t}`, "draft");
    await signIn(context, writer.email);
    await page.goto(`/blog/${id}/edit`);
    await clickReady(titleField(page));
    // A seeded draft already reads as saved, so wait for the server to take it.
    const savedHere = takenSave(page, `Saved here ${t}`);
    await titleField(page).fill(`Saved here ${t}`);
    await savedHere;
    await expectSaved(page);

    let failing = true;
    let refused = 0;
    await page.route("**/api/blog/draft", async (route) => {
      if (!failing) return route.continue();
      await route.fulfill({ status: 503, body: "" });
      refused += 1;
    });
    await titleField(page).fill(`Never saved ${t}`);
    await throughBlogLink(page);
    await expect.poll(() => refused).toBeGreaterThan(0);

    const newer = `Saved elsewhere ${t}`;
    const other = await openAs(browser, writer.email, `/blog/${id}/edit`);
    try {
      await clickReady(titleField(other.page));
      const savedThere = takenSave(other.page, newer);
      await titleField(other.page).fill(newer);
      await savedThere;
    } finally {
      await other.context.close();
    }

    failing = false;
    // Loaded afresh in the same tab, so only what the tab kept could differ.
    await page.goto(`/blog/${id}/edit`);
    await clickReady(titleField(page));
    await expect(titleField(page)).toHaveValue(newer);
    // Longer than the pause, so anything about to write over it would have.
    await page.waitForTimeout(3_000);
    await expect(titleField(page)).toHaveValue(newer);
    await shot(page, testInfo, "newer-save-wins");
    await expectServerHas(
      browser,
      writer.email,
      id,
      newer,
      "We picked up litter at Mission Bay.",
    );
    await restoreOwnWords(page, `Never saved ${t}`);
  });

  test("Confirm a newer save from somewhere else still wins after leaving the draft by its address with a failed save", async ({
    context,
    page,
    browser,
  }, testInfo) => {
    const writer = await makeWriter();
    const t = tag();
    const id = await seedPost(writer, `Addressed ${t}`, "draft");
    await signIn(context, writer.email);
    await page.goto(`/blog/${id}/edit`);
    await clickReady(titleField(page));

    let failing = true;
    let refused = 0;
    await page.route("**/api/blog/draft", async (route) => {
      if (!failing) return route.continue();
      refused += 1;
      // The page that sent it may be gone, and the request with it.
      await route.fulfill({ status: 503, body: "" }).catch(() => {});
    });
    await titleField(page).fill(`Never saved ${t}`);
    await page.goto("/blog");
    await expect.poll(() => refused).toBeGreaterThan(0);

    const newer = `Saved elsewhere ${t}`;
    const other = await openAs(browser, writer.email, `/blog/${id}/edit`);
    try {
      await clickReady(titleField(other.page));
      const savedThere = takenSave(other.page, newer);
      await titleField(other.page).fill(newer);
      await savedThere;
    } finally {
      await other.context.close();
    }

    failing = false;
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/blog/${id}/edit$`));
    await clickReady(titleField(page));
    await expect(titleField(page)).toHaveValue(newer);
    // Nothing is typed, so nothing here may write over it.
    await page.waitForTimeout(4_000);
    await expect(titleField(page)).toHaveValue(newer);
    await shot(page, testInfo, "newer-save-after-address");
    await expectServerHas(
      browser,
      writer.email,
      id,
      newer,
      "We picked up litter at Mission Bay.",
    );
    await restoreOwnWords(page, `Never saved ${t}`);
  });

  test("Confirm a title typed after Restore is still there when the draft is opened again before its save lands", async ({
    context,
    page,
    browser,
  }, testInfo) => {
    const writer = await makeWriter();
    const t = tag();
    const first = `Original ${t}`;
    const third = `Rewritten ${t}`;
    const words = "We stacked the chairs.";
    await signIn(context, writer.email);
    await page.goto("/blog/new");
    await clickReady(postField(page));
    for (const title of [first, `Middle ${t}`]) {
      const taken = takenSave(page, title);
      await titleField(page).fill(title);
      await taken;
      await expectSaved(page);
    }
    if (isPhone(page)) await click(button(page, /More/));
    await click(
      page
        .getByRole("button", { name: "History" })
        .or(page.getByRole("menuitem", { name: /History/ }))
        .first(),
    );
    const history = page.getByRole("dialog", { name: "Version history" });
    await click(history.getByRole("button", { name: "Restore" }).last());
    await expect(page.getByText(/^Restored the version from/)).toBeVisible();
    await expect(titleField(page)).toHaveValue(first);

    let held = 0;
    let letThrough = () => {};
    const released = new Promise<void>((resolve) => (letThrough = resolve));
    await page.route("**/api/blog/draft", async (route) => {
      held += 1;
      await released;
      await route.continue();
    });
    await titleField(page).fill(third);
    await throughBlogLink(page);
    await click(tab(page, /Your drafts/));
    // The new title hasn't landed, so the row still has the restored one.
    await click(titleLink(page, first));
    await expect(titleField(page)).toHaveValue(third);
    expect(held, "the save sent on leaving is being held").toBeGreaterThan(0);
    letThrough();

    const taken = takenSave(page, words);
    await postField(page).fill(words);
    await taken;
    await expect(titleField(page)).toHaveValue(third);
    await shot(page, testInfo, "title-after-restore");
    const id = page.url().match(/\/blog\/([0-9a-f-]{36})/)![1]!;
    await expectServerHas(browser, writer.email, id, third, words);
  });

  test("Confirm going Back to a draft's editor after reading other posts shows the saved title, and typing on keeps it", async ({
    context,
    page,
    browser,
  }, testInfo) => {
    const writer = await makeWriter();
    const publisher = await makePublisher();
    const t = tag();
    const before = `Long ago ${t}`;
    const after = `Just now ${t}`;
    const words = "We washed the vans.";
    const id = await seedPost(writer, before, "draft");
    const others = [1, 2, 3, 4, 5, 6].map((n) => `Reading ${n} ${t}`);
    const otherIds: string[] = [];
    for (const title of others) {
      otherIds.push(await seedPost(publisher, title, "published"));
    }
    const editor = new RegExp(`/blog/${id}/edit$`);
    await signIn(context, writer.email);
    await page.goto("/blog?tab=drafts");
    await click(titleLink(page, before));
    await expect(page).toHaveURL(editor);
    const saved = takenSave(page, after);
    await titleField(page).fill(after);
    await saved;
    // Lost if the editor is built again.
    await titleField(page).evaluate((el) =>
      Object.assign(el, { sameEditor: true }),
    );

    for (const [i, title] of others.entries()) {
      await throughBlogLink(page);
      await click(titleLink(page, title));
      // The feed's card has the same heading, so wait for the post's address.
      await expect(page).toHaveURL(new RegExp(`/blog/${otherIds[i]}$`));
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
    }
    await backUntil(page, editor);
    await expect(titleField(page)).toBeVisible();
    expect(
      await titleField(page).evaluate((el) => "sameEditor" in el),
      "enough posts were read for the editor to be built again",
    ).toBe(false);
    await expect(titleField(page)).toHaveValue(after);

    const taken = takenSave(page, words);
    await clickReady(postField(page));
    await postField(page).fill(words);
    await taken;
    await expect(titleField(page)).toHaveValue(after);
    await shot(page, testInfo, "editor-built-again");
    await expectServerHas(browser, writer.email, id, after, words);
  });

  // A new post that no save has reached yet: only the tab has its words.
  const NEW_POST = /\/blog\/new$/;

  /**
   * Holds every save until `answer` says whether the server takes it. Saves
   * sent afterwards are answered the same way until it's called again.
   */
  async function holdSaves(page: Page) {
    let how: "land" | "fail" = "land";
    let held = 0;
    let open = () => {};
    const answered = new Promise<void>((resolve) => (open = resolve));
    await page.route("**/api/blog/draft", async (route) => {
      held += 1;
      await answered;
      // The page that sent it may be gone, and the request with it.
      if (how === "land") await route.continue().catch(() => {});
      else await route.fulfill({ status: 503, body: "" }).catch(() => {});
    });
    return {
      held: () => held,
      answer(next: "land" | "fail") {
        how = next;
        open();
      },
    };
  }

  /** Answers the save that's held, and waits until the page has the answer. */
  async function answerHeld(
    page: Page,
    saves: Awaited<ReturnType<typeof holdSaves>>,
    how: "land" | "fail",
  ) {
    const answer = page.waitForResponse((r) =>
      r.url().endsWith("/api/blog/draft"),
    );
    saves.answer(how);
    await (await answer).finished();
  }

  /**
   * Opens New post from the Blog, writes, and leaves before the pause is over,
   * so the post's first save is the one sent on leaving. It's held.
   */
  async function leaveNewPost(context: BrowserContext, page: Page) {
    const writer = await makeWriter();
    const title = `First words ${tag()}`;
    const words = "We mended the nets.";
    await signIn(context, writer.email);
    await page.goto("/blog");
    await openNewPost(page);
    const saves = await holdSaves(page);
    await titleField(page).fill(title);
    await postField(page).fill(words);
    // Lost if the editor is built again.
    await titleField(page).evaluate((el) =>
      Object.assign(el, { sameEditor: true }),
    );
    await throughBlogLink(page);
    await expect.poll(saves.held, "one save, sent on leaving").toBe(1);
    return { writer, title, words, saves };
  }

  async function expectWords(page: Page, title: string, words: string) {
    await expect(titleField(page)).toHaveValue(title);
    await expect(postField(page)).toHaveText(words);
    await expect(MAIN(page).getByText(/saved elsewhere/)).toHaveCount(0);
  }

  /** Leaves the editor, and finds the post once among the writer's own. */
  async function expectOneDraft(page: Page, title: string) {
    await throughBlogLink(page);
    await click(tab(page, /Your drafts/));
    const row = MAIN(page).getByRole("link", { name: title });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Draft");
  }

  for (const [when, how, name] of [
    [
      "before",
      "land",
      "Confirm Back before a new post's first save is answered shows its words, and the save that lands leaves one draft",
    ],
    [
      "before",
      "fail",
      "Confirm Back before a new post's first save is answered shows its words, and after it fails they're still saved as one draft",
    ],
    [
      "after",
      "land",
      "Confirm Back after a new post's first save landed shows its words, and leaves one draft",
    ],
    [
      "after",
      "fail",
      "Confirm Back after a new post's first save failed shows its words, and they're saved as one draft",
    ],
  ] as const) {
    test(name, async ({ context, page }, testInfo) => {
      const { title, words, saves } = await leaveNewPost(context, page);
      if (when === "after") await answerHeld(page, saves, how);
      await backUntil(page, NEW_POST);
      await expectWords(page, title, words);
      if (when === "before") {
        await answerHeld(page, saves, how);
        await expectWords(page, title, words);
      }
      await shot(page, testInfo, `back-${when}-${how}`);
      saves.answer("land");
      await expectOneDraft(page, title);
    });
  }

  test("Confirm a new post's words are there after its first save failed and Next threw the editor away", async ({
    context,
    page,
  }, testInfo) => {
    const { title, words, saves } = await leaveNewPost(context, page);
    await answerHeld(page, saves, "fail");

    // Next keeps only a few left pages, so open several more.
    for (const [link, address] of [
      ["Home", /:\d+\/$/],
      // Events adds the view and date it shows to its address, and a link
      // pressed before that lands is undone by it, so wait for both.
      ["Events", /\/events\?view=\w+&date=[\d-]+(&.*)?$/],
      ["Announcements", /\/announcements$/],
      ["Shared files", /\/files$/],
      ["Leaderboards", /\/leaderboards$/],
    ] as const) {
      const menu = await openMenu(page);
      await click(
        menu
          .getByRole("link", { name: link, exact: true })
          .filter({ visible: true })
          .first(),
      );
      await expect(page).toHaveURL(address);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    await backUntil(page, NEW_POST);
    await expect(titleField(page)).toBeVisible();
    expect(
      await titleField(page).evaluate((el) => "sameEditor" in el),
      "enough pages were opened for the editor to be built again",
    ).toBe(false);
    await expectWords(page, title, words);
    await shot(page, testInfo, "new-post-built-again");
    saves.answer("land");
    await expectOneDraft(page, title);
  });

  test("Confirm a new post whose first save failed keeps its words through Back and a reload, is saved once, and New post then opens empty", async ({
    context,
    page,
  }, testInfo) => {
    const { title, words, saves } = await leaveNewPost(context, page);
    await answerHeld(page, saves, "fail");
    await backUntil(page, NEW_POST);
    await expectWords(page, title, words);
    await reloadFromTop(page);
    await expectWords(page, title, words);
    await shot(page, testInfo, "new-post-reloaded");

    const taken = takenSave(page, words);
    saves.answer("land");
    await taken;
    await expectOneDraft(page, title);
    await openNewPost(page);
    await expectEmptyEditor(page);
  });

  test("Confirm Back to a new post's editor after its first save refreshed Your drafts shows its words", async ({
    context,
    page,
  }, testInfo) => {
    const { title, words, saves } = await leaveNewPost(context, page);
    await click(tab(page, /Your drafts/));
    await expect(page).toHaveURL(/\/blog\?tab=drafts$/);
    const row = MAIN(page).getByRole("link", { name: title });
    await expect(row).toHaveCount(0);
    saves.answer("land");
    await expect(row).toHaveCount(1);

    await backUntil(page, NEW_POST);
    await expectWords(page, title, words);
    await shot(page, testInfo, "back-after-drafts-refreshed");
    await expectOneDraft(page, title);
  });

  /** The sizes of the pictures that have loaded outside the post's text. */
  const picturesBesideText = (page: Page) =>
    MAIN(page)
      .locator("img:visible")
      .evaluateAll((images) =>
        (images as HTMLImageElement[])
          .filter((i) => !i.closest('[role="textbox"]') && i.complete)
          .map((i) => `${i.naturalWidth}x${i.naturalHeight}`),
      );

  /** The cover and the image in the post's text have both loaded. */
  async function expectPictures(page: Page) {
    await expect
      .poll(() => picturesBesideText(page), { timeout: 15_000 })
      .toContain("1600x900");
    const inText = postField(page).locator("img");
    await expect(inText).toHaveCount(1);
    await expect
      .poll(() => inText.evaluate((i: HTMLImageElement) => i.naturalWidth), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
  }

  for (const [how, name] of [
    [
      "fail",
      "Confirm a new post's cover and text image show after its save failed on leaving, Back and a reload, and stay on the saved post",
    ],
    [
      "land",
      "Confirm a new post's cover and text image show after its save landed on leaving, Back and a reload, and stay on the saved post",
    ],
  ] as const) {
    test(name, async ({ context, page, browser }, testInfo) => {
      const writer = await makeWriter();
      const title = `Pictured ${tag()}`;
      await signIn(context, writer.email);
      await page.goto("/blog");
      await openNewPost(page);

      // Uploads and images are real. Only saving is refused.
      let saving = false;
      let sent: { id: string; fields: { coverFileId: string; body: string } };
      await page.route("**/api/blog/draft", async (route) => {
        sent = route.request().postDataJSON();
        if (saving) await route.continue().catch(() => {});
        else {
          await route.fulfill({ status: 503, body: "" }).catch(() => {});
        }
      });

      await chooseImage(page, await makePhoto(browser, 1600, 900, "beach.jpg"));
      const crop = page.getByRole("dialog", { name: "Crop the cover" });
      await click(crop.getByRole("button", { name: "Save cover" }));
      await expect(crop).toBeHidden();
      await titleField(page).fill(title);
      await click(postField(page));
      await postField(page).pressSequentially("Our boat.");
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        clickReady(
          page
            .getByRole("toolbar", { name: "Post formatting" })
            .getByRole("button", { name: "Image", exact: true }),
        ),
      ]);
      await chooser.setFiles(await makePhoto(browser, 800, 600, "boat.jpg"));
      await page
        .getByRole("textbox", { name: /^Image description/ })
        .fill("A boat");
      await click(button(page, "Add image"));
      await expectPictures(page);

      saving = how === "land";
      const answer = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/blog/draft") &&
          (r.request().postData() ?? "").includes(title) &&
          r.ok() === saving,
      );
      await throughBlogLink(page);
      await (await answer).finished();
      const { id, fields } = sent!;
      const cover = fields.coverFileId;
      const image = fields.body.match(/data-file-id="[0-9a-f-]{36}"/)?.[0];
      expect(cover, "the save carries the cover").toBeTruthy();
      expect(image, "the save carries the image in the text").toBeTruthy();

      await backUntil(page, NEW_POST);
      // Saving works again by the time the page is read: a stored picture's
      // address comes from HQ.
      saving = true;
      await reloadFromTop(page);
      await expect(titleField(page)).toHaveValue(title);
      await expectPictures(page);
      await shot(page, testInfo, `pictures-after-reload-${how}`);

      const saved = async () =>
        (
          await getDb()
            .select({
              title: blogPosts.title,
              cover: blogPosts.coverFileId,
              body: blogPosts.body,
            })
            .from(blogPosts)
            .where(eq(blogPosts.id, id))
        )[0];
      await expect
        .poll(async () => (await saved())?.title, { timeout: 25_000 })
        .toBe(title);
      expect((await saved())!.cover).toBe(cover);
      expect((await saved())!.body).toContain(image!);

      const again = `${title} again`;
      const taken = takenSave(page, again);
      await titleField(page).fill(again);
      await taken;
      const after = (await saved())!;
      expect(after.title).toBe(again);
      expect(after.cover).toBe(cover);
      expect(after.body).toContain(image!);
    });
  }
});

// Writing one post after another through HQ's own links, with no page loaded in
// between. A page that was left may stay in the document, hidden, so what's
// looked for here has to be on screen.
/**
 * Reloads with the page scrolled to the top. The browser restores the scroll,
 * and the accessibility check that runs at once would find controls under the
 * fixed top bar.
 */
async function reloadFromTop(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.reload();
}

async function throughBlogLink(page: Page) {
  await click(
    page
      .getByRole("link", { name: "Blog", exact: true })
      .filter({ visible: true })
      .first(),
  );
  // Until the address changes, going Back would skip past the editor.
  await expect(page).toHaveURL(/\/blog$/);
}

async function openNewPost(page: Page) {
  await click(
    page
      .getByRole("link", { name: "New post" })
      .or(page.getByRole("button", { name: "New post" }))
      .filter({ visible: true })
      .first(),
  );
  await expect(page.getByRole("heading", { name: "New post" })).toBeVisible();
}

async function expectEmptyEditor(page: Page) {
  await expect(titleField(page)).toHaveValue("");
  await expect(postField(page)).toHaveText("");
  // A publisher's editor offers Publish instead.
  await expect(button(page, /^(Submit for approval|Publish)$/)).toBeEnabled();
}

async function writePost(page: Page, title: string, words: string) {
  await titleField(page).fill(title);
  await pickCategory(page, "Recap");
  await postField(page).fill(words);
}

const savedLine = (page: Page) => saveLine(page).filter({ visible: true });

/** Each title is a draft of its own. */
async function expectDrafts(page: Page, titles: string[], state: string) {
  await click(tab(page, /Your drafts/));
  for (const title of titles) {
    const row = MAIN(page).getByRole("link", { name: title });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(state);
  }
}

test("Confirm after leaving a saved post, Back shows its words and New post starts an empty one that doesn't write over it", async ({
  context,
  page,
}, testInfo) => {
  const writer = await makeWriter();
  const first = `Tide pools ${tag()}`;
  const second = `Food bank ${tag()}`;
  await signIn(context, writer.email);
  await page.goto("/blog");
  // A page load from here on would lose this mark.
  await page.evaluate(() => Object.assign(window, { stayed: true }));

  await openNewPost(page);
  await writePost(page, first, "We counted sea stars.");
  await expect(savedLine(page)).toBeVisible({ timeout: 15_000 });
  await throughBlogLink(page);

  await page.goBack();
  await expect(titleField(page)).toHaveValue(first);
  await expect(postField(page)).toHaveText("We counted sea stars.");
  await expect(button(page, "Submit for approval")).toBeEnabled();

  await throughBlogLink(page);
  await openNewPost(page);
  await expectEmptyEditor(page);
  await writePost(page, second, "We sorted cans.");
  await expect(savedLine(page)).toBeVisible({ timeout: 15_000 });
  await throughBlogLink(page);
  await expectDrafts(page, [first, second], "Draft");
  expect(await page.evaluate(() => "stayed" in window)).toBe(true);
  await shot(page, testInfo, "two-drafts");
});

test("Confirm after submitting a post, New post starts an empty one that can be submitted too, leaving two posts", async ({
  context,
  page,
}, testInfo) => {
  // New post is used at both widths by the case that goes Back to a saved post,
  // and Submit and the category picker by the member who writes and submits.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter();
  const first = `Trail day ${tag()}`;
  const second = `Pancake night ${tag()}`;
  await signIn(context, writer.email);
  await page.goto("/blog");
  await page.evaluate(() => Object.assign(window, { stayed: true }));

  for (const title of [first, second]) {
    await openNewPost(page);
    await expectEmptyEditor(page);
    await writePost(page, title, `All about ${title}.`);
    await click(button(page, "Submit for approval"));
    await expect(MAIN(page).getByRole("link", { name: title })).toBeVisible();
  }
  await expectDrafts(page, [first, second], "Waiting for approval");
  expect(await page.evaluate(() => "stayed" in window)).toBe(true);
  await shot(page, testInfo, "two-submitted");
});

test("Confirm a publisher who sent a post back finds no dialog left open when it's submitted again, and can send it back or approve it", async ({
  context,
  page,
  browser,
}, testInfo) => {
  // Send back and Approve are used at both widths, to their results, by the case
  // where a publisher sends a post back with a note and then approves it.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter();
  const publisher = await makePublisher();
  const title = `Twice ${tag()}`;
  const id = await seedPost(writer, title, "submitted");
  await signIn(context, publisher.email);
  await page.goto("/blog");
  await page.evaluate(() => Object.assign(window, { stayed: true }));

  const openFromWaiting = async () => {
    // Choosing the tab again reads the list afresh.
    await click(tab(page, "Feed"));
    await expect(page).toHaveURL(/\/blog$/);
    await click(tab(page, /Waiting for approval/));
    await click(titleLink(page, title));
    await expect(page).toHaveURL(new RegExp(`/blog/${id}$`));
    await expect(button(page, "Approve and publish")).toBeEnabled();
    await expect(button(page, "Send back…")).toBeEnabled();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  const sendBackWith = async (note: string) => {
    await click(button(page, "Send back…"));
    const dialog = page.getByRole("dialog", { name: `Send back ${title}` });
    await expect(dialog.getByRole("textbox")).toHaveValue("");
    await dialog.getByRole("textbox").fill(note);
    await click(dialog.getByRole("button", { name: "Send back", exact: true }));
    await expect(page).toHaveURL(/\/blog\?tab=waiting$/);
    await expect(dialog).toBeHidden();
  };
  // The author's part happens in a browser of their own.
  const submitAgain = async () => {
    const author = await openAs(browser, writer.email, `/blog/${id}/edit`);
    try {
      await clickReady(button(author.page, "Submit for approval"));
      await expect(author.page.getByText("Sent for approval.")).toBeVisible();
    } finally {
      await author.context.close();
    }
  };

  await openFromWaiting();
  await sendBackWith("Add who drove.");
  await submitAgain();
  await openFromWaiting();
  await sendBackWith("Add the date too.");
  await submitAgain();
  await openFromWaiting();
  await click(button(page, "Approve and publish"));
  await expect(button(page, "Approve and publish")).toHaveCount(0);
  await expect(button(page, "More for this post")).toBeVisible();
  expect(await page.evaluate(() => "stayed" in window)).toBe(true);
  await shot(page, testInfo, "approved-after-two-send-backs");
});

test("Confirm a post unpublished and published again opens with no dialog left over and a menu that works", async ({
  context,
  page,
}, testInfo) => {
  // Unpublish in the post's menu is confirmed at both widths by the case that
  // unpublishes and deletes, and the bar's Publish by the image's words case.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const publisher = await makePublisher();
  const title = `Back again ${tag()}`;
  const id = await seedPost(publisher, title, "published");
  const address = new RegExp(`/blog/${id}$`);
  await signIn(context, publisher.email);
  await page.goto("/blog");
  await page.evaluate(() => Object.assign(window, { stayed: true }));
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));

  await click(titleLink(page, title));
  await expect(page).toHaveURL(address);
  await fromMore(page, "Unpublish…");
  await click(confirm.getByRole("button", { name: "Unpublish", exact: true }));
  await expect(page).toHaveURL(/\/blog$/);

  await click(tab(page, /Your drafts/));
  await click(titleLink(page, title));
  await click(button(page, "Publish"));
  await expect(page).toHaveURL(address);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(confirm).toHaveCount(0);

  await fromMore(page, "Unpublish…");
  await expect(confirm.getByText(`Unpublish ${title}?`)).toBeVisible();
  await expect(
    confirm.getByRole("button", { name: "Unpublish", exact: true }),
  ).toBeEnabled();
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toHaveCount(0);
  expect(await page.evaluate(() => "stayed" in window)).toBe(true);
  await shot(page, testInfo, "published-again");
});

test("Confirm Back after publishing a new post skips its editor, and the post stays published", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const title = `Published once ${tag()}`;
  await signIn(context, publisher.email);
  await page.goto("/blog");
  await page.evaluate(() => Object.assign(window, { stayed: true }));

  await openNewPost(page);
  await writePost(page, title, "We planted forty trees.");
  await expect(savedLine(page)).toBeVisible({ timeout: 15_000 });
  await click(button(page, "Publish"));
  await expect(page).toHaveURL(/\/blog\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const address = page.url();

  await page.goBack();
  await expect(page).toHaveURL(/\/blog$/);
  await expect(page.getByRole("button", { name: "Delete draft…" })).toHaveCount(
    0,
  );
  await expect(titleField(page)).toHaveCount(0);

  // Back shows the Blog as it was left, so choose the tabs to read it afresh:
  // the post is listed once among the writer's own and not as a draft, and
  // it's in the feed.
  await click(tab(page, /Your drafts/));
  await expect(page).toHaveURL(/\/blog\?tab=drafts$/);
  const own = MAIN(page).getByRole("link", { name: title });
  await expect(own).toHaveCount(1);
  await expect(own).not.toContainText("Draft");
  await click(tab(page, "Feed"));
  await click(titleLink(page, title));
  // The feed's card has the same heading, so wait for the post's address.
  await expect(page).toHaveURL(address);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(button(page, "More for this post")).toBeVisible();
  expect(await page.evaluate(() => "stayed" in window)).toBe(true);
  await shot(page, testInfo, "after-back");
});

const DRAFT_SAVE = "**/api/blog/draft";

/** The names under which the browser keeps the blog editor's unsent work. */
const blogKeys = (page: Page) =>
  page.evaluate(() =>
    [localStorage, sessionStorage]
      .flatMap((store) => Object.keys(store))
      .filter((key) => /^blog-(words|new-post):/.test(key)),
  );

/**
 * Starts a new post whose saves all fail and leaves it through the Blog link, so
 * its words are only in this browser. Returns what was typed.
 */
async function writeUnsavedPost(page: Page) {
  const t = tag();
  const typed = [`Private title ${t}`, `Private words ${t}`];
  await page.goto("/blog");
  await openNewPost(page);
  await expectEmptyEditor(page);
  await page.route(DRAFT_SAVE, (route) => route.fulfill({ status: 503 }));
  await writePost(page, typed[0]!, typed[1]!);
  await throughBlogLink(page);
  for (const text of typed) {
    await expect.poll(() => storedInBrowser(page)).toContain(text);
  }
  expect((await blogKeys(page)).join("\n")).toContain("blog-words:");
  return typed;
}

/**
 * The editor notes which new post to take up again only once it finds the member
 * signed out. A sign-out has to drop that note too, so one is put there.
 */
async function plantNewPostNote(page: Page, memberId: string) {
  await page.evaluate(
    (key) => sessionStorage.setItem(key, crypto.randomUUID()),
    draftKey("blog-new-post", memberId),
  );
  expect((await blogKeys(page)).join("\n")).toContain("blog-new-post:");
}

/** Back to the post left unsaved, with what was typed in it. */
async function reopenByBack(page: Page, title: string) {
  await page.evaluate(() => {
    history.back();
  });
  await expect(titleField(page).filter({ visible: true })).toHaveValue(title);
}

async function expectNoBlogWork(page: Page, typed: string[]) {
  await expectGone(page, typed);
  await expectNotOnScreen(page, typed);
  expect(await blogKeys(page)).toEqual([]);
}

/**
 * Back from the sign-in screen asks for a signed-in page, which sends the reader
 * to sign in again. The redirect has to finish before the screen is read.
 */
async function expectNothingAfterBack(page: Page, typed: string[]) {
  const loaded = page.waitForEvent("load");
  await page.evaluate(() => {
    history.back();
  });
  await loaded;
  await expect(signInHeading(page)).toBeVisible();
  // A page brought back by Back would store its words again within this.
  await page.waitForTimeout(1500);
  await expect(signInHeading(page)).toBeVisible();
  await expectNoBlogWork(page, typed);
}

test.describe("signing out with a new post that hasn't saved", () => {
  // A service worker's requests can't be failed from the test.
  test.use({ serviceWorkers: "block" });

  for (const way of WAYS) {
    const fromEditor = way === "the account menu";
    const name = fromEditor
      ? "Confirm signing out from the account menu on a new post that hasn't saved removes its words from the browser, and Back doesn't bring them back"
      : "Confirm signing out from the menu drawer after leaving a new post that hasn't saved removes its words from the browser, and Back doesn't bring them back";
    test(name, async ({ context, page }, testInfo) => {
      test.skip(!fromEditor && !isPhone(page), "only a phone has the drawer");
      const writer = await makeWriter();
      await signIn(context, writer.email);
      const typed = await writeUnsavedPost(page);
      // A phone's editor has no menu button, so the drawer is used from the
      // page it was left for.
      if (fromEditor) await reopenByBack(page, typed[0]!);
      await plantNewPostNote(page, writer.id);
      // A development server's badge sits over the sidebar's account button.
      await page.addStyleTag({ content: "nextjs-portal { display: none }" });

      await signOut(page, way, writer.lastName);

      await expectNoBlogWork(page, typed);
      await shot(page, testInfo, "blog-signed-out");
      await expectNothingAfterBack(page, typed);
    });
  }

  test("Confirm signing out in another tab sends a tab with an unsaved new post to sign-in with nothing of it left, even after Back", async ({
    context,
    page,
  }) => {
    const writer = await makeWriter();
    await signIn(context, writer.email);
    const typed = await writeUnsavedPost(page);
    await reopenByBack(page, typed[0]!);
    await plantNewPostNote(page, writer.id);
    const other = await context.newPage();
    await other.goto("/");

    await signOut(other, "the account menu", writer.lastName);

    await expect(signInHeading(page)).toBeVisible();
    await expectNoBlogWork(page, typed);
    await expectNothingAfterBack(page, typed);
  });
});

test.describe("reloading a new post whose last words were sent twice", () => {
  // A service worker's requests can't be failed from the test.
  test.use({ serviceWorkers: "block" });

  for (const failing of [false, true]) {
    const name = failing
      ? "Confirm a reloaded new post keeps Version history, and says it can't save, when its last words were sent twice and saves now fail"
      : "Confirm a reloaded new post says Draft · Saved and opens Version history when its last words were sent twice";
    test(name, async ({ context, page }) => {
      const writer = await makeWriter();
      const title = `Sent twice ${tag()}`;
      await signIn(context, writer.email);
      await page.goto("/blog");
      await openNewPost(page);
      await expectEmptyEditor(page);
      await titleField(page).fill(title);
      await expectSaved(page);
      // The page sends the same words again as it closes, and that answer never
      // arrives: the tab is left expecting the save it already has.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const key = Object.keys(sessionStorage).find((k) =>
              k.startsWith("blog-words:"),
            );
            const kept = key && JSON.parse(sessionStorage.getItem(key)!);
            if (!kept || !kept.landed) return false;
            const id = crypto.randomUUID();
            sessionStorage.setItem(
              key,
              JSON.stringify({
                ...kept,
                base: { savedAt: kept.landed, saves: [id] },
                landed: null,
                saveId: id,
              }),
            );
            return true;
          }),
        )
        .toBe(true);
      if (failing) {
        await page.route(DRAFT_SAVE, (route) => route.fulfill({ status: 503 }));
      }

      await page.reload();

      await expect(titleField(page)).toHaveValue(title);
      if (failing) {
        await expect(
          page.getByText("Couldn't save. Trying again."),
        ).toBeVisible();
      } else {
        await expect(savedLine(page)).toBeVisible();
      }
      // A button beside the title on a wide screen, under More on a phone.
      if (isPhone(page)) await click(button(page, "More for this post"));
      await click(
        page
          .getByRole("button", { name: "History" })
          .or(page.getByRole("menuitem", { name: /History/ }))
          .first(),
      );
      const history = page.getByRole("dialog", { name: "Version history" });
      await expect(history.getByText("Current")).toBeVisible();
    });
  }
});

const visibleLinks = (page: Page, title: string) =>
  MAIN(page).getByRole("link", { name: title }).filter({ visible: true });

/**
 * Your drafts lists all the writer's posts: a published one shows its views and
 * no Draft label.
 */
async function expectOwnRows(page: Page, published: string[], draft: string) {
  const row = visibleLinks(page, draft);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Draft");
  for (const title of published) {
    const own = visibleLinks(page, title);
    await expect(own).toHaveCount(1);
    await expect(own).toContainText(/\d+ views?/);
    await expect(own).not.toContainText("Draft");
  }
}

/** The stored posts whose title holds this text. */
const postsTitled = (text: string) =>
  getDb()
    .select()
    .from(blogPosts)
    .where(like(blogPosts.title, `%${text}%`));

/** The page a new post was written on keeps the earlier editor hidden. */
const shownTitle = (page: Page) => titleField(page).filter({ visible: true });

/** Starts a new post with this title and waits for it to save. */
async function saveNewPost(page: Page, title: string) {
  await page.goto("/blog");
  await openNewPost(page);
  await expectEmptyEditor(page);
  await titleField(page).fill(title);
  await expectSaved(page);
}

/** Gives the open post what publishing needs, and waits for that to save. */
async function completePost(page: Page, words: string) {
  const taken = takenSave(page, words);
  await pickCategory(page, "Recap");
  await postField(page).fill(words);
  await taken;
}

async function expectStillEmpty(page: Page) {
  await expect(shownTitle(page)).toHaveValue("");
  // Words kept for another post would arrive after the editor opens.
  await page.waitForTimeout(1000);
  await expect(shownTitle(page)).toHaveValue("");
  await expect(postField(page).filter({ visible: true })).toHaveText("");
}

test.describe("after a new post is finished somewhere else", () => {
  // A service worker's requests can't be failed from the test.
  test.use({ serviceWorkers: "block" });

  test("Confirm a new post left while signed out, then published from Your drafts, leaves New post empty for a second post", async ({
    context,
    page,
  }, testInfo) => {
    const publisher = await makePublisher();
    const t = tag();
    const first = `First ${t}`;
    const second = `Second ${t}`;
    await signIn(context, publisher.email);
    await saveNewPost(page, first);
    await completePost(page, "Words of the first.");
    await context.clearCookies();
    const changed = `${first} again`;
    await titleField(page).fill(changed);
    await expect(
      page
        .getByText("Couldn't save. Reload the page, then try again.")
        .filter({ visible: true }),
    ).toBeVisible();
    expect((await blogKeys(page)).join("\n")).toContain("blog-new-post:");

    await page.goto("/notifications");
    await expect(page.getByLabel("Email")).toBeVisible();
    await signIn(context, publisher.email);
    await page.goto("/blog?tab=drafts");
    const taken = takenSave(page, changed);
    // The server has the title as last saved; the words typed since are here.
    await click(visibleLinks(page, first).first());
    await expect(page).toHaveURL(/\/edit$/);
    await expect(shownTitle(page)).toHaveValue(changed);
    await taken;
    await click(button(page, "Publish"));
    await expect(page).toHaveURL(/\/blog\/[0-9a-f-]{36}$/);
    const published = await postsTitled(t);
    expect(published.map((post) => post.title)).toEqual([changed]);

    await page.goto("/blog");
    await openNewPost(page);
    await expectStillEmpty(page);
    await writePost(page, second, "Words of the second.");
    await expect(savedLine(page)).toBeVisible();
    await shot(page, testInfo, "second-post-after-sign-in");

    const posts = await postsTitled(t);
    expect(posts.map((post) => post.title).sort()).toEqual([changed, second]);
    expect(posts.find((post) => post.title === changed)).toEqual(published[0]);
    await page.goto("/blog?tab=drafts");
    await expectOwnRows(page, [changed], second);
    await openFeed(page, t);
    await expect(visibleLinks(page, changed)).toHaveCount(1);
    await expect(visibleLinks(page, second)).toHaveCount(0);
  });

  for (const words of ["saved", "never saved"] as const) {
    test(`Confirm a reload just after the app refreshes the page keeps a ${words} new post's words`, async ({
      context,
      page,
    }) => {
      const writer = await makeWriter();
      const title = `Gap ${tag()}`;
      await signIn(context, writer.email);
      if (words === "saved") {
        await saveNewPost(page, title);
      } else {
        await page.goto("/blog");
        await openNewPost(page);
        await expectEmptyEditor(page);
        await page.route(DRAFT_SAVE, (route) => route.fulfill({ status: 503 }));
        await titleField(page).fill(title);
        await expect(
          page.getByText("Couldn't save. Trying again."),
        ).toBeVisible();
      }
      expect(
        await page.evaluate(() => Boolean(history.state?.blogPost)),
        "the history entry names the new post",
      ).toBe(true);

      // A refresh writes the history entry again without the post's id. The
      // reload is in the same script, before the editor can render again.
      const reloaded = page.waitForEvent("load");
      await page.evaluate(() => {
        const rest = { ...history.state };
        delete rest.blogPost;
        History.prototype.replaceState.call(history, rest, "");
        location.reload();
      });
      await reloaded;

      await expect(titleField(page)).toHaveValue(title);
    });
  }

  for (const end of ["deleting", "publishing"] as const) {
    test(`Confirm Back after ${end} a new post from its edit page opens an empty New post that saves as its own post`, async ({
      context,
      page,
    }, testInfo) => {
      const author =
        end === "publishing" ? await makePublisher() : await makeWriter();
      const t = tag();
      const title = `Done ${t}`;
      const fresh = `Fresh ${t}`;
      await signIn(context, author.email);
      await saveNewPost(page, title);
      if (end === "publishing") await completePost(page, "Words to publish.");
      await throughBlogLink(page);
      await click(tab(page, /Your drafts/));
      await click(visibleLinks(page, title).first());
      await expect(page).toHaveURL(/\/edit$/);
      await expect(shownTitle(page)).toHaveValue(title);
      if (end === "deleting") {
        await click(button(page, "Delete draft…"));
        const confirm = page
          .getByRole("alertdialog")
          .or(page.getByRole("dialog"));
        await click(
          confirm.getByRole("button", { name: "Delete draft", exact: true }),
        );
        await expect(page).toHaveURL(/\/blog$/);
      } else {
        await click(button(page, "Publish"));
        await expect(page).toHaveURL(/\/blog\/[0-9a-f-]{36}$/);
      }
      const before = await postsTitled(t);
      expect(before).toHaveLength(end === "deleting" ? 0 : 1);

      for (let i = 0; i < 5 && !page.url().endsWith("/blog/new"); i++) {
        await page.evaluate(() => {
          history.back();
        });
        await page.waitForTimeout(700);
      }
      await expect(page).toHaveURL(/\/blog\/new$/);
      await expectStillEmpty(page);
      await shownTitle(page).fill(fresh);
      await expect(savedLine(page)).toBeVisible();
      await shot(page, testInfo, `new-post-after-${end}`);

      const posts = await postsTitled(t);
      expect(posts.map((post) => post.title).sort()).toEqual(
        end === "deleting" ? [fresh] : [title, fresh],
      );
      if (end === "publishing") {
        expect(posts.find((post) => post.title === title)).toEqual(before[0]);
      }
      await page.goto("/blog?tab=drafts");
      await expectOwnRows(page, end === "publishing" ? [title] : [], fresh);
      if (end === "deleting") {
        await expect(visibleLinks(page, title)).toHaveCount(0);
      }
      if (end === "publishing") {
        await openFeed(page, t);
        await expect(visibleLinks(page, title)).toHaveCount(1);
      }
    });
  }
});

const postsWithId = (id: string) =>
  getDb().select().from(blogPosts).where(eq(blogPosts.id, id));

test.describe("deleting a post with its editor open", () => {
  // A service worker's requests can't be failed from the test.
  test.use({ serviceWorkers: "block" });

  test("Confirm a draft whose delete fails keeps its unsaved words, which save once requests work again", async ({
    context,
    page,
  }, testInfo) => {
    const writer = await makeWriter();
    const t = tag();
    const id = await seedPost(writer, `Kept ${t}`, "draft");
    const changed = `Kept ${t} with more`;
    const editPath = `/blog/${id}/edit`;
    await signIn(context, writer.email);
    await page.goto(editPath);
    await expect(titleField(page)).toHaveValue(`Kept ${t}`);
    await clickReady(titleField(page));
    await page.route(DRAFT_SAVE, (route) => route.fulfill({ status: 503 }));
    await titleField(page).fill(changed);
    await expect(page.getByText("Couldn't save. Trying again.")).toBeVisible();

    // The delete is a Server Action: a POST to the page with its own header.
    let refused = 0;
    const isEditPage = (url: URL) => url.pathname === editPath;
    await page.route(isEditPage, async (route) => {
      const request = route.request();
      if (request.method() === "POST" && request.headers()["next-action"]) {
        refused++;
        await route.abort("failed");
      } else {
        await route.fallback();
      }
    });
    await click(button(page, "Delete draft…"));
    const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await click(
      confirm.getByRole("button", { name: "Delete draft", exact: true }),
    );
    await expect(
      page.getByText(
        "Couldn't delete the draft. Check your connection and try again.",
      ),
    ).toBeVisible();
    expect(refused, "the delete request was failed").toBeGreaterThan(0);
    // The dialog may still be open over the fields.
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(titleField(page)).toHaveValue(changed);
    await shot(page, testInfo, "delete-failed");

    // A failed save is tried again every 10 seconds, with nothing more typed.
    const taken = takenSave(page, changed);
    await page.unroute(isEditPage);
    await page.unroute(DRAFT_SAVE);
    await taken;
    const [post] = await postsWithId(id);
    expect(post?.title).toBe(changed);
  });

  test("Confirm Back to the edit page of a post deleted from its own page doesn't bring the post back", async ({
    context,
    page,
  }, testInfo) => {
    const publisher = await makePublisher();
    const t = tag();
    const title = `Gone ${t}`;
    const id = await seedPost(publisher, title, "published");
    await signIn(context, publisher.email);
    await page.goto(`/blog/${id}/edit`);
    await expect(titleField(page)).toHaveValue(title);

    // Through HQ's links, so the editor is still held when Back returns to it.
    await throughBlogLink(page);
    await clickReady(searchPosts(page));
    // The unsearched list stays up until the search answers.
    const answered = page.waitForResponse((r) => {
      const url = new URL(r.url());
      return (
        url.pathname === "/api/blog/posts" && url.searchParams.get("q") === t
      );
    });
    await searchPosts(page).fill(t);
    await answered;
    await click(titleLink(page, title));
    // The card has the post's heading too, so wait for its address.
    await expect(page).toHaveURL(new RegExp(`/blog/${id}$`), {
      timeout: 15_000,
    });
    await fromMore(page, "Delete…");
    const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await click(confirm.getByRole("button", { name: "Delete post" }));
    await expect(page.getByText("Deleted.")).toBeVisible();
    expect(await postsWithId(id)).toHaveLength(0);

    for (let i = 0; i < 5 && !page.url().endsWith(`/blog/${id}/edit`); i++) {
      await page.evaluate(() => {
        history.back();
      });
      await page.waitForTimeout(700);
    }
    await expect(page).toHaveURL(new RegExp(`/blog/${id}/edit$`));
    const editor = titleField(page).filter({ visible: true });
    const notFound = page
      .getByText("This post doesn't exist or was deleted.")
      .filter({ visible: true });
    await expect(editor.or(notFound).first()).toBeVisible();
    // A held editor can show for a moment before the page is read again.
    await page.waitForTimeout(1500);
    if (await editor.isVisible()) {
      await editor.fill(`${title} typed after`);
      await expect(
        page
          .getByText("Couldn't save. Reload the page, then try again.")
          .filter({ visible: true }),
      ).toBeVisible({ timeout: 15_000 });
    } else {
      await expect(notFound).toBeVisible();
    }
    await shot(page, testInfo, "back-after-delete");
    expect(await postsWithId(id)).toHaveLength(0);
  });
});

test.describe("following a link right after typing in Search posts", () => {
  // A service worker's requests can't be held back by the test.
  test.use({ serviceWorkers: "block" });

  for (const target of ["a post card", "Notifications"] as const) {
    test(`Confirm ${target} opens when it's followed right after typing in Search posts`, async ({
      context,
      page,
    }) => {
      // The bell is in the top bar on a phone and the sidebar on a desktop.
      test.skip(target === "a post card" && !isPhone(page), SAME_AT_ANY_WIDTH);
      const publisher = await makePublisher();
      const t = tag();
      const title = `Followed ${t}`;
      const id = await seedPost(publisher, title, "published");
      await signIn(context, publisher.email);
      await page.goto("/blog");
      const link =
        target === "a post card"
          ? titleLink(page, title)
          : page
              .getByRole("link", { name: /^Notifications/ })
              .filter({ visible: true })
              .first();
      const href = target === "a post card" ? `/blog/${id}` : "/notifications";
      await expect(link).toHaveAttribute("href", href);
      await clickReady(searchPosts(page));
      await link.scrollIntoViewIfNeeded();

      // The page takes longer to arrive than the search waits after typing.
      let held = 0;
      await page.route(
        (url) => url.pathname === href,
        async (route) => {
          held++;
          await new Promise((done) => setTimeout(done, 1500));
          await route.continue().catch(() => {});
        },
      );
      // Typed and followed in one script, so the link is always followed
      // before the search has run. The text matches the card, which stays.
      await searchPosts(page).evaluate(
        (input, [text, to]) => {
          const set = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          )!.set!;
          (input as HTMLInputElement).focus();
          set.call(input, text);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          const anchor = [
            ...document.querySelectorAll<HTMLAnchorElement>(`a[href="${to}"]`),
          ].find((a) => a.checkVisibility())!;
          setTimeout(() => anchor.click(), 100);
        },
        [t, href] as const,
      );

      await expect(page).toHaveURL((url) => url.pathname === href, {
        timeout: 15_000,
      });
      expect(held, "the page's answer was held back").toBeGreaterThan(0);
      // The search's own change of address mustn't bring the Blog back.
      await page.waitForTimeout(1000);
      expect(new URL(page.url()).pathname).toBe(href);
    });
  }
});

test.describe("picking a filter right after typing in Search posts", () => {
  for (const pick of ["an Archive month", "a card's category"] as const) {
    test(`Confirm ${pick} picked right after typing in Search posts keeps the search`, async ({
      context,
      page,
    }) => {
      test.skip(
        pick === "an Archive month" && isPhone(page),
        "Phones have no Archive box.",
      );
      test.skip(
        pick === "a card's category" && !isPhone(page),
        SAME_AT_ANY_WIDTH,
      );
      const publisher = await makePublisher();
      const t = tag();
      const wanted = `Searched ${t}`;
      const unsearched = `Unsearched ${tag()}`;
      const otherKind = `Other kind ${t}`;
      await seedPost(publisher, unsearched, "published");
      await seedPost(publisher, otherKind, "published", {
        categoryIds: [await categoryId("Service")],
      });
      await seedPost(publisher, wanted, "published");
      await signIn(context, publisher.email);
      await page.goto("/blog");
      const month = new Intl.DateTimeFormat("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "America/Los_Angeles",
      }).format(new Date());
      const link =
        pick === "an Archive month"
          ? MAIN(page).getByRole("link", {
              name: new RegExp(`^${month}\\s*\\d+`),
            })
          : item(page, wanted).getByRole("link", {
              name: "Recap",
              exact: true,
            });
      const href = (await link.getAttribute("href"))!;
      const param = pick === "an Archive month" ? "month" : "category";
      const picked = new URL(href, page.url()).searchParams.get(param);
      expect(picked, `the link picks a ${param}`).toBeTruthy();
      await clickReady(searchPosts(page));

      // Typed and picked in one script, so the pick always comes before the
      // search has run.
      await searchPosts(page).evaluate(
        (input, [text, to]) => {
          const set = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          )!.set!;
          (input as HTMLInputElement).focus();
          set.call(input, text);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          [...document.querySelectorAll<HTMLAnchorElement>("main a")]
            .find((a) => a.getAttribute("href") === to && a.checkVisibility())!
            .click();
        },
        [t, href] as const,
      );

      const showsBoth = async () => {
        await expect(page).toHaveURL(
          (url) =>
            url.searchParams.get("q") === t &&
            url.searchParams.get(param) === picked,
          { timeout: 15_000 },
        );
        await expect(searchPosts(page)).toHaveValue(t);
        await expect(titleLink(page, wanted)).toBeVisible();
        await expect(titleLink(page, unsearched)).toHaveCount(0);
        if (pick === "an Archive month") {
          await expect(
            MAIN(page).getByText(new RegExp(`Month\\s*${month}`)),
          ).toBeVisible();
        } else {
          await expect(titleLink(page, otherKind)).toHaveCount(0);
        }
      };
      await showsBoth();
      // A change of address still waiting would have happened by now.
      await page.waitForTimeout(1000);
      await showsBoth();
    });
  }
});

test("Confirm opening the menu right after typing in Search posts keeps the search", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only a phone has a menu button.");
  const publisher = await makePublisher();
  const t = tag();
  const wanted = `Searched ${t}`;
  const unsearched = `Unsearched ${tag()}`;
  await seedPost(publisher, unsearched, "published");
  await seedPost(publisher, wanted, "published");
  await signIn(context, publisher.email);
  await page.goto("/blog");
  await expect(titleLink(page, unsearched)).toBeVisible();
  // The menu button is a link to the menu's page until the app takes it over.
  const menuButton = page.getByRole("button", { name: "Open menu" });
  await expect(menuButton).toHaveAttribute("href", "/menu");
  await clickReady(searchPosts(page));

  // Typed and opened in one script, so the menu always opens before the
  // search has run.
  await searchPosts(page).evaluate((input, text) => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    (input as HTMLInputElement).focus();
    set.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    [...document.querySelectorAll<HTMLAnchorElement>('a[href="/menu"]')]
      .find((a) => a.checkVisibility())!
      .click();
  }, t);

  const drawer = page.getByRole("dialog").first();
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/blog" && url.searchParams.get("q") === t,
  );
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(searchPosts(page)).toHaveValue(t);
  await expect(titleLink(page, wanted)).toBeVisible();
  await expect(titleLink(page, unsearched)).toHaveCount(0);
});

test.describe("the tab title while a post loads", () => {
  // A service worker's requests can't be held back by the test.
  test.use({ serviceWorkers: "block" });

  test("Confirm the tab keeps the app's name while a followed post card's page is still on its way, and after it arrives", async ({
    context,
    page,
  }) => {
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    const publisher = await makePublisher();
    const title = `Named ${tag()}`;
    const id = await seedPost(publisher, title, "published");
    await signIn(context, publisher.email);
    // The signed-in app goes by the name the chapter has saved.
    const name = appName(await getChapterSettings(getDb()));
    // Quiet, so what the app fetches ahead for the cards is already here.
    await page.goto("/blog", { waitUntil: "networkidle" });
    await expect(page).toHaveTitle(name);

    // Every title the document has from here on, however briefly.
    await page.evaluate(() => {
      const titles = [document.title];
      Object.assign(window, { titles });
      new MutationObserver(() => titles.push(document.title)).observe(
        document.documentElement,
        { subtree: true, childList: true, characterData: true },
      );
    });
    let held = 0;
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === `/blog/${id}`,
      async (route) => {
        const headers = route.request().headers();
        // What's fetched ahead goes through: the skeleton is drawn from it.
        if (
          headers["next-router-prefetch"] ||
          headers["next-router-segment-prefetch"]
        ) {
          await route.fallback();
          return;
        }
        held++;
        await released;
        await route.continue().catch(() => {});
      },
    );

    await click(titleLink(page, title));
    await expect(page).toHaveURL(new RegExp(`/blog/${id}$`));
    await expect(
      MAIN(page).locator("[aria-busy]").filter({ visible: true }).first(),
    ).toBeVisible();
    await expect.poll(() => held).toBeGreaterThan(0);
    expect(await page.title(), "while the post is on its way").toBe(name);

    release();
    await expect(button(page, "More for this post")).toBeVisible();
    await expect(page).toHaveTitle(name);
    const titles = await page.evaluate(
      () => (window as unknown as { titles: string[] }).titles,
    );
    expect([...new Set(titles)], "every title along the way").toEqual([name]);
  });
});

test.describe("signed out while writing a new post", () => {
  const PASSWORD = "a-long-made-up-password-for-tests";

  // Sign-in attempts are limited per client address, so each test has its own.
  test.beforeEach(async ({ context }) => {
    await context.setExtraHTTPHeaders({
      "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
    });
  });

  /** A member who can sign in again through the form. */
  async function makeSignInMember() {
    const db = getDb();
    const t = tag();
    const email = `blog-signed-out-${t}@example.test`;
    const { id: accountId } = await createAccount(db, {
      email,
      password: PASSWORD,
      name: `Pat ${t}`,
    });
    await db
      .insert(members)
      .values({ firstName: "Pat", lastName: t, email, accountId });
    return { email };
  }

  for (const [press, savedFirst, name] of [
    [
      "Submit for approval",
      true,
      "Confirm signing in again after Submit for approval brings back a saved new post's words, as the one post",
    ],
    [
      "Submit for approval",
      false,
      "Confirm signing in again after Submit for approval brings back a never-saved new post's words, as one post",
    ],
    [
      "Save draft",
      true,
      "Confirm signing in again after Save draft brings back a saved new post's words, as the one post",
    ],
    [
      "Save draft",
      false,
      "Confirm signing in again after Save draft brings back a never-saved new post's words, as one post",
    ],
  ] as const) {
    test(name, async ({ context, page }, testInfo) => {
      const member = await makeSignInMember();
      const t = tag();
      const title = `Signed out ${t}`;
      const typed = savedFirst ? `${title} more` : title;
      const words = "We cleared the creek.";
      // Every post that any save names, which must only ever be one.
      const posts = new Set<string>();
      page.on("request", (r) => {
        if (r.url().endsWith("/api/blog/draft")) {
          posts.add((r.postDataJSON() as { id: string }).id);
        }
      });
      await signIn(context, member.email);
      await page.goto("/blog");
      await openNewPost(page);

      if (savedFirst) {
        const taken = takenSave(page, title);
        await writePost(page, title, words);
        await taken;
        await context.clearCookies();
        await titleField(page).fill(typed);
      } else {
        await context.clearCookies();
        await writePost(page, typed, words);
      }
      await click(button(page, press));
      const signedOut = page
        .getByRole("dialog", { name: "You're signed out" })
        .or(page.getByRole("alertdialog", { name: "You're signed out" }));
      await expect(signedOut).toBeVisible();
      await click(control(signedOut, "Sign in"));
      // Words typed before the page is ready are lost.
      await clickReady(page.getByLabel("Email"));
      await page.getByLabel("Email").fill(member.email);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      const taken = takenSave(page, typed);
      await click(page.getByRole("button", { name: "Sign in", exact: true }));

      await expect(page).toHaveURL(/\/blog\/new$/);
      await expect(titleField(page)).toHaveValue(typed);
      await expect(postField(page)).toHaveText(words);
      await taken;
      await expect(savedLine(page)).toBeVisible();
      await shot(page, testInfo, "signed-in-again");

      const onePost = async () => {
        const rows = await getDb()
          .select({ id: blogPosts.id, title: blogPosts.title })
          .from(blogPosts)
          .where(like(blogPosts.title, `${title}%`));
        expect(rows.map((r) => r.title)).toEqual([typed]);
        expect([...posts], "every save named the one post").toEqual([
          rows[0]!.id,
        ]);
      };
      await onePost();
      await throughBlogLink(page);
      await openNewPost(page);
      await expectEmptyEditor(page);
      await throughBlogLink(page);
      await click(tab(page, /Your drafts/));
      await expect(MAIN(page).getByRole("link", { name: title })).toHaveCount(
        1,
      );
      await onePost();
    });
  }

  test.describe("when someone else signs in", () => {
    // A service worker's requests can't be failed from the test.
    test.use({ serviceWorkers: "block" });

    test("Confirm a different member who signs in after a session ends on an unsaved new post gets an empty New post, with nothing of the first member's, even after Back", async ({
      context,
      page,
    }, testInfo) => {
      const writer = await makeWriter();
      const next = await makeSignInMember();
      await signIn(context, writer.email);
      const typed = await writeUnsavedPost(page);
      await reopenByBack(page, typed[0]!);
      await context.clearCookies();
      await page.unroute(DRAFT_SAVE);

      await click(button(page, "Submit for approval"));
      const dialog = page
        .getByRole("dialog", { name: "You're signed out" })
        .or(page.getByRole("alertdialog", { name: "You're signed out" }));
      await expect(dialog).toBeVisible();
      // Both kinds of the first member's work are now in the tab.
      const firsts = await blogKeys(page);
      expect(firsts.join("\n")).toContain("blog-words:");
      expect(firsts.join("\n")).toContain("blog-new-post:");
      await click(control(dialog, "Sign in"));
      await clickReady(page.getByLabel("Email"));
      await page.getByLabel("Email").fill(next.email);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await click(page.getByRole("button", { name: "Sign in", exact: true }));

      const expectNoneOfTheFirst = async () => {
        await expectGone(page, typed);
        await expectNotOnScreen(page, typed);
        const keys = await blogKeys(page);
        for (const key of firsts) expect(keys).not.toContain(key);
      };
      await expect(page).toHaveURL(/\/blog\/new$/);
      await expectEmptyEditor(page);
      // A page still held from before would store its words within this.
      await page.waitForTimeout(1500);
      await expectNoneOfTheFirst();
      await shot(page, testInfo, "blog-someone-else-signed-in");

      for (let back = 0; back < 2; back++) {
        await page.evaluate(() => {
          history.back();
        });
        await page.waitForTimeout(1500);
        await expectNoneOfTheFirst();
      }
      await page.goto("/blog/new");
      await expectEmptyEditor(page);
      await expectNoneOfTheFirst();
    });
  });
});

test("Confirm the audit log calls an unpublished post A blog draft and a published one by its title", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const t = tag();
  const unread = `Unannounced ${t}`;
  const live = `Announced ${t}`;
  await seedPost(publisher, unread, "draft");
  await seedPost(publisher, live, "published");

  const reader = await makeWriter("Rowan");
  const [role] = await getDb()
    .insert(roles)
    .values({ name: `Audit ${t}` })
    .returning({ id: roles.id });
  await getDb()
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "see-the-audit-log" });
  await getDb()
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: reader.id });

  await signIn(context, reader.email);
  await page.goto(`/admin/audit?person=${publisher.id}`);
  await expect(MAIN(page).getByText(live).first()).toBeVisible();
  await expect(MAIN(page).getByText("A blog draft").first()).toBeVisible();
  await expect(page.getByText(unread)).toHaveCount(0);
  await shot(page, testInfo, "audit-log-blog-titles");
});

test("Confirm publishing a post says members were notified, and publishing it again after unpublishing says only that it's published", async ({
  context,
  page,
}, testInfo) => {
  // Unpublish in the post's menu is confirmed at both widths by the case that
  // unpublishes and deletes, and the bar's Publish by the image's words case.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const publisher = await makePublisher();
  const title = `Told once ${tag()}`;
  const id = await seedPost(publisher, title, "draft");
  await signIn(context, publisher.email);

  await page.goto(`/blog/${id}/edit`);
  await click(button(page, "Publish"));
  await expect(
    page.getByText("Published. Members were notified.", { exact: true }),
  ).toBeVisible();

  await fromMore(page, "Unpublish…");
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await click(confirm.getByRole("button", { name: "Unpublish", exact: true }));
  await expect(page.getByText(/^Unpublished\. It's in /)).toBeVisible();

  // A fresh page, so the first toast can't be taken for the second.
  await page.goto(`/blog/${id}/edit`);
  await click(button(page, "Publish"));
  await expect(
    page.getByText("Published.", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByText(/members were notified/i)).toHaveCount(0);
  await shot(page, testInfo, "published-a-second-time");
});

test("Confirm approving a post that was published before says only its author was notified", async ({
  context,
  page,
  browser,
}, testInfo) => {
  // Approve and the bar's Submit are used at both widths by the send-back and
  // approve case, and Unpublish by the case that unpublishes and deletes.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter();
  const publisher = await makePublisher();
  const title = `Approved again ${tag()}`;
  const id = await seedPost(writer, title, "submitted");
  const shown = (text: string | RegExp) =>
    page.getByText(text).filter({ visible: true });
  await signIn(context, publisher.email);

  await page.goto(`/blog/${id}`);
  await click(button(page, "Approve and publish"));
  await expect(
    shown(`Published. ${writer.name} and members were notified.`),
  ).toBeVisible();

  await fromMore(page, "Unpublish…");
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await click(confirm.getByRole("button", { name: "Unpublish", exact: true }));
  await expect(shown(/^Unpublished\. It's in /)).toBeVisible();

  const author = await openAs(browser, writer.email, `/blog/${id}/edit`);
  try {
    await click(button(author.page, "Submit for approval"));
    await expect(author.page.getByText("Sent for approval.")).toBeVisible();
  } finally {
    await author.context.close();
  }

  // A fresh page, so the first toast can't be taken for the second.
  await page.goto(`/blog/${id}`);
  await click(button(page, "Approve and publish"));
  await expect(shown(`Published. ${writer.name} was notified.`)).toBeVisible();
  await expect(shown(/members were notified/i)).toHaveCount(0);
  await shot(page, testInfo, "approved-a-second-time");
});

test("Confirm sending back a post by a member whose first name has two words says Note to Mary Ann, not just Mary", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const writer = await makeWriter("Mary Ann");
  const publisher = await makePublisher();
  const title = `Two words ${tag()}`;
  await seedPost(writer, title, "submitted");

  await signIn(context, publisher.email);
  await page.goto("/blog");
  await click(tab(page, /Waiting for approval/));
  await click(titleLink(page, title));
  await click(button(page, "Send back…"));
  const dialog = page.getByRole("dialog", { name: `Send back ${title}` });
  await expect(
    dialog.getByText("Note to Mary Ann", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Say what to change. Mary Ann sees it above the post."),
  ).toBeVisible();
  await shot(page, testInfo, "send-back-two-word-first-name");
});
