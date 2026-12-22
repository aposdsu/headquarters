// The blog's chapter-wide things, run one at a time: the featured post, the
// categories, and the two files the chapter website reads.
import { getDb } from "../../server/db/index.ts";
import { blogCategories } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { r2URL } from "../support/ports";
import { test, expect } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";
import { runQueuedWorkUntil } from "./shared-files-helpers";
import {
  MAIN,
  button,
  fromMore,
  item,
  makePublisher,
  openFeed,
  seedPost,
  tag,
} from "./blog-helpers";

needsDatabase();

test("Confirm Feature at the top puts that post first with a Featured label, featuring another replaces it and Stop featuring undoes it", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const t = tag();
  const older = await seedPost(publisher, `Older ${t}`, "published");
  const newer = await seedPost(publisher, `Newer ${t}`, "published");
  await signIn(context, publisher.email);
  const feature = async (id: string, name: string) => {
    await page.goto(`/blog/${id}`);
    await fromMore(page, name);
  };
  const firstTitle = () =>
    MAIN(page)
      .getByRole("link", { name: new RegExp(`(Older|Newer) ${t}`) })
      .first();

  await feature(older, "Feature at the top");
  await expect(
    page.getByText("Featured at the top of the Blog."),
  ).toBeVisible();
  await page.goto("/blog");
  await expect(item(page, `Older ${t}`)).toContainText("Featured");
  await expect(firstTitle()).toHaveText(new RegExp(`Older ${t}`));
  await shot(page, testInfo, "featured");
  // Only the plain feed pins it: a search shows newest first.
  await openFeed(page, t);
  await expect(firstTitle()).toHaveText(new RegExp(`Newer ${t}`));

  await feature(newer, "Feature at the top");
  await expect(
    page.getByText("Featured at the top of the Blog."),
  ).toBeVisible();
  await page.goto("/blog");
  await expect(MAIN(page).getByText("Featured", { exact: true })).toHaveCount(
    1,
  );
  await feature(newer, "Stop featuring");
  await expect(page.getByText("Stopped featuring it.")).toBeVisible();
  await page.goto("/blog");
  await expect(MAIN(page).getByText("Featured", { exact: true })).toHaveCount(
    0,
  );
});

test("Confirm a publisher adds, renames, moves and deletes categories, and deleting one that posts use asks first with the count", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const t = tag().slice(0, 5);
  await signIn(context, publisher.email);
  await page.goto("/settings/chapter/blog");
  for (const name of ["Recap", "Service", "Fellowship", "Spotlight"]) {
    await expect(item(page, name)).toBeVisible();
  }
  const names = async () =>
    (await getDb().select().from(blogCategories))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => c.name);
  const dialog = page.getByRole("dialog");
  const more = async (name: string, choice: string) => {
    await click(button(page, `More for ${name}`));
    await click(page.getByRole("menuitem", { name: choice }));
  };

  await click(button(page, "Add category"));
  await dialog.getByLabel("Name").fill("Recap");
  await click(dialog.getByRole("button", { name: "Add category" }));
  await expect(
    dialog.getByText("There's already a category called Recap."),
  ).toBeVisible();
  await dialog.getByLabel("Name").fill(`Trips ${t}`);
  await click(dialog.getByRole("button", { name: "Add category" }));
  await expect(page.getByText("Added.")).toBeVisible();
  await expect(item(page, `Trips ${t}`)).toContainText("No posts");

  await more(`Trips ${t}`, "Rename…");
  await dialog.getByLabel("Name").fill(`Hikes ${t}`);
  await click(dialog.getByRole("button", { name: "Save" }));
  await expect(page.getByText("Renamed.")).toBeVisible();

  await more(`Hikes ${t}`, "Move up");
  await expect(page.getByText("Moved.")).toBeVisible();
  await expect.poll(async () => (await names()).at(-2)).toBe(`Hikes ${t}`);
  await shot(page, testInfo, "categories");

  const [added] = (await getDb().select().from(blogCategories)).filter(
    (c) => c.name === `Hikes ${t}`,
  );
  await seedPost(publisher, `Uses it ${t}`, "published", {
    categoryIds: [added!.id],
  });
  await page.reload();
  await more(`Hikes ${t}`, "Delete…");
  const confirm = page.getByRole("alertdialog").or(dialog);
  await expect(confirm.getByText(/1 posts? uses? it\./)).toBeVisible();
  await click(confirm.getByRole("button", { name: "Delete category" }));
  await expect.poll(names).not.toContain(`Hikes ${t}`);
});

test("Confirm Chapter settings Blog gives the two public addresses and says when they were last rebuilt, or that the rebuild didn't finish", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  const title = `Public ${tag()}`;
  await seedPost(publisher, title, "published", { readers: "public" });
  const list = async () => {
    const response = await page.request.get("/blog-public/posts.json");
    return response.ok() ? await response.text() : "";
  };
  await runQueuedWorkUntil(async () => (await list()).includes(title));

  await signIn(context, publisher.email);
  await page.goto("/settings/chapter/blog");
  await expect(MAIN(page).getByText(/\/blog-public\/feed\.xml/)).toBeVisible();
  await expect(
    MAIN(page).getByText(/\/blog-public\/posts\.json/),
  ).toBeVisible();
  await expect(MAIN(page).getByText(/Last rebuilt /)).toBeVisible();
  await shot(page, testInfo, "rebuilt");

  // The next rebuild runs with storage out of reach.
  await seedPost(publisher, `${title} two`, "published", {
    readers: "public",
  });
  const { handlers } = await import("../../server/jobs/handlers.ts");
  const { processOutbox } = await import("../../server/jobs/outbox.ts");
  process.env.R2_TEST_URL = "http://127.0.0.1:1";
  try {
    await processOutbox(getDb(), handlers);
  } finally {
    process.env.R2_TEST_URL = r2URL;
  }
  await page.reload();
  await expect(
    MAIN(page).getByText("The last rebuild didn't finish."),
  ).toBeVisible();
  await shot(page, testInfo, "rebuild-failed");
});
