import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getAuthor,
  getBlogSettings,
  listTags,
} from "../../server/blog/read.ts";
import {
  blogCategories,
  blogPostCategories,
  blogPosts,
  members,
} from "../../server/db/schema.ts";
import { loadAccess } from "../../server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

let test: Awaited<ReturnType<typeof createTestDb>>;
let writer: string;
let recap: string;
beforeEach(async () => {
  test = await createTestDb();
  writer = randomUUID();
  await test.db.insert(members).values({
    id: writer,
    firstName: "Rae",
    lastName: "Kim",
    email: "rae@example.org",
  });
  const categories = await test.db.select().from(blogCategories);
  recap = categories.find((c) => c.name === "Recap")!.id;
});
afterEach(() => test.close());

async function post(state: "draft" | "published", tags: string[] = []) {
  const id = randomUUID();
  const at = new Date();
  await test.db.insert(blogPosts).values({
    id,
    authorMemberId: writer,
    title: "Beach day",
    slug: `beach-day-${id}`,
    state,
    tags,
    publishedAt: state === "published" ? at : null,
  });
  await test.db
    .insert(blogPostCategories)
    .values({ postId: id, categoryId: recap });
}

describe("The blog's settings", () => {
  it("count each category's published posts", async () => {
    await post("published");
    await post("published");
    await post("draft");
    const { categories } = await getBlogSettings(test.db);
    expect(categories.map((c) => [c.name, c.posts])).toEqual([
      ["Recap", 2],
      ["Service", 0],
      ["Fellowship", 0],
      ["Spotlight", 0],
    ]);
  });
});

describe("Suggested tags", () => {
  it("are the ones on published posts, the most used first", async () => {
    await post("published", ["beach", "food"]);
    await post("published", ["food"]);
    await post("draft", ["secret"]);
    expect(await listTags(test.db)).toEqual(["food", "beach"]);
  });
});

describe("An author's page", () => {
  it("counts only their published posts", async () => {
    await post("published");
    await post("draft");
    const access = (await loadAccess(test.db, writer))!;
    expect(await getAuthor(test.db, access, writer)).toMatchObject({
      name: "Rae Kim",
      posts: 1,
    });
  });
  it("is gone for someone who isn't in HQ", async () => {
    const access = (await loadAccess(test.db, writer))!;
    expect(await getAuthor(test.db, access, randomUUID())).toBeNull();
  });
});
