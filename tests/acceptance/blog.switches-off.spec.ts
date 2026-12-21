// With every feature switch off (second server): the blog's pages answer not
// found and nothing points to them. The public files still answer, because they
// never read a switch. The actions refusing is in blog.test.ts.
import { randomUUID } from "node:crypto";
import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { choice, openSearch } from "./search-helpers";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm every blog page answers not found while the blog switch is off, even for an admin", async ({
  context,
}) => {
  await signIn(context, SEEDED.admin);
  const id = randomUUID();
  for (const path of [
    "/blog",
    "/blog/new",
    `/blog/${id}`,
    `/blog/${id}/edit`,
    `/blog/authors/${id}`,
    "/settings/chapter/blog",
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
});

test("Confirm no menu entry, Chapter settings group, Search choice, notification kind or link points to the blog while it's off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const noBlogLinks = async () => {
    const paths = await page
      .getByRole("link")
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const path of paths) expect(path).not.toMatch(/\/blog($|\/)/);
  };
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Blog", exact: true }),
  ).toHaveCount(0);
  await noBlogLinks();
  await page.goto("/settings/chapter");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("main").getByText("Blog", { exact: true }),
  ).toHaveCount(0);
  await noBlogLinks();
  await page.goto("/settings/notifications");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(/blog post/i)).toHaveCount(0);
  await page.goto("/");
  await openSearch(page);
  await expect(choice(page, "Members")).toBeVisible();
  await expect(choice(page, "Blog posts")).toHaveCount(0);
});

test("Confirm a signed-out visitor gets the feed and the post list with no redirect, switch off or not, and other names are not found", async ({
  request,
}) => {
  for (const path of ["/blog-public/feed.xml", "/blog-public/posts.json"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    // Before anything has ever been published there may be no file yet, but
    // there is never a redirect to sign in.
    expect([200, 404], path).toContain(response.status());
    expect(response.headers()["x-content-type-options"], path).toBe("nosniff");
  }
  for (const name of [
    "..%2Ffeed.xml",
    "%2E%2E",
    "abcdefghijklmnopqrstuv%2F.webp",
    "abcdefghijklmnopqrstuv.svg",
    "abcdefghijklmnopqrstuv.webp",
  ]) {
    const response = await request.get(`/blog-public/media/${name}`, {
      maxRedirects: 0,
    });
    expect(response.status(), name).toBe(404);
  }
});
