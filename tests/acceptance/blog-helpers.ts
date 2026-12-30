// Helpers for the blog's browser specs. Not a test file. Every test makes its own
// writer, publisher and readers, puts a tag of its own in every title, and reads
// the shared feed only after searching that tag, so parallel tests never see
// each other's posts.
//
// Assumed on the screens, where the design gives no exact accessible name:
// - a post card, a row in Your drafts, Waiting for approval or Chapter settings,
//   and a comment are each a listitem or an article in <main>;
// - a card's title is a link to the post;
// - the editor's body is a textbox named "Post".
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import {
  publishBlogPost,
  saveBlogDraft,
  submitBlogPost,
} from "../../server/actions/blog.ts";
import { getDb } from "../../server/db/index.ts";
import {
  blogCategories,
  blogPosts,
  grants,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import type { BlogFields } from "../../lib/blog.ts";
import { expect } from "../support/test";
import { THIS_TERM, makeMember } from "./roster-helpers";
import { click, control } from "./shell-helpers";

export const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);
export const MAIN = (page: Page) => page.getByRole("main");

export type Person = Awaited<ReturnType<typeof makeMember>> & { name: string };

export async function makeWriter(firstName = "Wren"): Promise<Person> {
  const lastName = `Writer${tag()}`;
  const made = await makeMember({ firstName, lastName, signIn: true });
  return { ...made, name: `${firstName} ${lastName}` };
}

/** A member whose only grant is "Publish blog posts". */
export async function makePublisher(): Promise<Person> {
  const person = await makeWriter("Diego");
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Blog ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "publish-blog-posts" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: person.id });
  return person;
}

export async function categoryId(name: string) {
  const [row] = await getDb()
    .select({ id: blogCategories.id })
    .from(blogCategories)
    .where(eq(blogCategories.name, name));
  if (!row) throw new Error(`No blog category is named ${name}.`);
  return row.id;
}

async function fieldsFor(
  title: string,
  over: Partial<BlogFields>,
): Promise<BlogFields> {
  return {
    title,
    coverFileId: null,
    coverDescription: "",
    categoryIds: [await categoryId("Recap")],
    tags: [],
    body: "<p>We picked up litter at Mission Bay.</p>",
    excerpt: "",
    readers: "members",
    slug: null,
    metaDescription: null,
    sharingImageFileId: null,
    ...over,
  };
}

async function done<T extends { ok: boolean }>(result: Promise<T>) {
  const r = await result;
  if (!r.ok) throw new Error(`Seeding a post failed: ${JSON.stringify(r)}`);
}

/** The base an editor that just read the post would send with its words. */
export async function baseOf(id: string) {
  const [post] = await getDb()
    .select({ savedAt: blogPosts.savedAt })
    .from(blogPosts)
    .where(eq(blogPosts.id, id));
  return { savedAt: post?.savedAt.toISOString() ?? null, saves: [] };
}

/** A post in the state asked for, seeded the way the editor's actions leave it. */
export async function seedPost(
  author: Pick<Person, "id">,
  title: string,
  state: "draft" | "submitted" | "published",
  over: Partial<BlogFields> = {},
) {
  const id = randomUUID();
  const actor = { memberId: author.id };
  const fields = await fieldsFor(title, over);
  const written = async () => ({ id, fields, base: await baseOf(id) });
  await done(saveBlogDraft(getDb(), actor, await written()));
  if (state === "submitted") {
    const input = { ...(await written()), publishAt: null };
    await done(submitBlogPost(getDb(), actor, input));
  }
  if (state === "published") {
    const input = { ...(await written()), publishAt: null };
    await done(publishBlogPost(getDb(), actor, input));
  }
  return id;
}

// ---- screens ---------------------------------------------------------------

/** A card or row holding this text. */
export const item = (page: Page, text: string | RegExp) =>
  MAIN(page)
    .getByRole("article")
    .or(MAIN(page).getByRole("listitem"))
    .filter({ hasText: text })
    .first();

export const titleLink = (page: Page, title: string) =>
  MAIN(page).getByRole("link", { name: title }).first();

export const tab = (page: Page, name: string | RegExp) =>
  page
    .getByRole("tab", { name })
    .or(control(MAIN(page), name))
    .first();

export const searchPosts = (page: Page) =>
  page
    .getByRole("searchbox", { name: "Search posts" })
    .or(page.getByRole("textbox", { name: "Search posts" }))
    .first();

export async function openFeed(page: Page, search: string) {
  await page.goto("/blog");
  // The unsearched list stays up until the search answers, so wait for that.
  const answered = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      url.pathname === "/api/blog/posts" && url.searchParams.get("q") === search
    );
  });
  await searchPosts(page).fill(search);
  await answered;
}

export const titleField = (page: Page) =>
  page.getByRole("textbox", { name: "Title", exact: true });
export const postField = (page: Page) =>
  page.getByRole("textbox", { name: "Post", exact: true });
export const saveLine = (page: Page) => page.getByText(/^Draft · Saved/);
export const button = (page: Page, name: string | RegExp) =>
  page
    .getByRole("button", { name, exact: typeof name === "string" })
    .filter({ visible: true })
    .first();

/** Picks one category in the checkbox list and closes it. */
export async function pickCategory(page: Page, name: string) {
  await click(button(page, /Choose categories/));
  await click(page.getByRole("checkbox", { name, exact: true }));
  await page.keyboard.press("Escape");
}

/** An item in the post's "…" menu. */
export async function fromMore(page: Page, name: string) {
  await click(button(page, "More for this post"));
  await click(
    page
      .getByRole("menuitem", { name, exact: true })
      .or(page.getByRole("button", { name, exact: true }))
      .first(),
  );
}

export async function expectSaved(page: Page) {
  await expect(saveLine(page)).toBeVisible({ timeout: 15_000 });
}
