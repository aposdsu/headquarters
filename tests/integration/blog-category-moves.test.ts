// Moving a blog category swaps it with the one beside it in the list, even
// when two categories were given the same place.
import { asc } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  addBlogCategory,
  moveBlogCategory,
} from "../../server/actions/blog.ts";
import { blogCategories } from "../../server/db/schema.ts";
import type { Database } from "../../server/db/index.ts";
import { hooks, useBlogWorld as blogWorld } from "../acceptance/blog-world.ts";

const state = vi.hoisted(() => ({
  db: null as unknown,
  forbidDb: false,
  dbReads: 0,
  switchReads: 0,
  published: [] as { delaySeconds: number }[],
}));
vi.mock("../../server/db/index.ts", async (original) =>
  (await import("../acceptance/blog-world.ts")).mockDb(state, await original()),
);
vi.mock("../../server/jobs/qstash.ts", async (original) =>
  (await import("../acceptance/blog-world.ts")).mockQStash(
    state,
    await original(),
  ),
);
hooks(state);
const world = blogWorld(state);

/** The chapter's list: by place, then name, with each one's place. */
async function list(db: Database) {
  const rows = await db
    .select()
    .from(blogCategories)
    .orderBy(asc(blogCategories.sortOrder), asc(blogCategories.name));
  return rows.map((c) => ({ id: c.id, name: c.name, sort_order: c.sortOrder }));
}

/** Recap 1, Alpha 2, Service 2 (a tie), Fellowship 3, Spotlight 4. */
async function withATie() {
  const w = await world();
  const exec = await w.publisher();
  const alpha = await w.ok(
    addBlogCategory(
      w.db,
      { memberId: exec.id },
      { name: "Alpha", sortOrder: 2 },
    ),
  );
  const names = async () => (await list(w.db)).map((c) => c.name);
  const idOf = async (name: string) =>
    (await list(w.db)).find((c) => c.name === name)!.id;
  const move = (name: string, direction: "up" | "down") =>
    idOf(name).then((categoryId) =>
      w.ok(
        moveBlogCategory(
          w.db,
          { memberId: exec.id },
          { categoryId, direction },
        ),
      ),
    );
  return { w, alpha, names, move };
}

describe("moving a blog category beside one with the same place", () => {
  it("Confirm moving a category up swaps it with the one directly above it in the list", async () => {
    const { names, move } = await withATie();
    expect(await names()).toEqual([
      "Recap",
      "Alpha",
      "Service",
      "Fellowship",
      "Spotlight",
    ]);
    await move("Service", "up");
    expect(await names()).toEqual([
      "Recap",
      "Service",
      "Alpha",
      "Fellowship",
      "Spotlight",
    ]);
  });

  it("Confirm moving a category down swaps it with the one directly below it in the list", async () => {
    const { names, move } = await withATie();
    await move("Alpha", "down");
    expect(await names()).toEqual([
      "Recap",
      "Service",
      "Alpha",
      "Fellowship",
      "Spotlight",
    ]);
  });

  it("Confirm no two categories share a place after a move", async () => {
    const { w, move } = await withATie();
    await move("Alpha", "up");
    const places = (await list(w.db)).map((c) => c.sort_order);
    expect(new Set(places).size).toBe(places.length);
  });
});
