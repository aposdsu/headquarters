// Changes to a post that's already approved, and images deleted from under one.
import { describe, expect, it, vi } from "vitest";
import { deleteStoredFiles } from "../../server/actions/stored-files.ts";
import { deleteBlogPost, sendBackBlogPost } from "../../server/actions/blog.ts";
import {
  findBlogPosts,
  getBlogPost,
  getEditorPost,
} from "../../server/blog/read.ts";
import { loadAccess } from "../../server/permissions/check.ts";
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

const AT = "2027-02-12T09:00";
const AT_INSTANT = "2027-02-12T17:00:00Z";
const LATER = "2027-02-13T10:30";
const LATER_INSTANT = "2027-02-13T18:30:00Z";

/** A member's post that a publisher approved for a later time. */
async function scheduled() {
  const w = await world();
  const exec = await w.publisher();
  const jordan = await w.member("Jordan", "Lee");
  const id = await w.draft(jordan, { title: "As approved" });
  await w.ok(w.submit(jordan, id, {}, AT));
  await w.approve(exec, id);
  const page = async (who: { id: string }) =>
    getBlogPost(w.db, (await loadAccess(w.db, who.id))!, id);
  return { w, exec, jordan, id, page };
}

describe("changes to a scheduled post", () => {
  it("a publisher reads and approves them, and they publish at its time", async () => {
    const { w, exec, jordan, id, page } = await scheduled();
    expect(await page(exec)).toBeNull();
    await w.ok(w.submit(jordan, id, { title: "Better title" }, AT));

    const waiting = await page(exec);
    expect(waiting).toMatchObject({
      title: "Better title",
      published: false,
      waiting: { changes: false },
      can: { approve: true },
    });
    const access = (await loadAccess(w.db, exec.id))!;
    expect(await findBlogPosts(w.db, access, "As approved")).toHaveLength(1);
    expect(await w.approve(exec, id)).toMatchObject({ state: "scheduled" });
    expect(await page(exec)).toBeNull();
    await w.runJobsAt(AT_INSTANT);
    expect(await w.post(id)).toMatchObject({
      state: "published",
      title: "Better title",
    });
  });

  it("a publisher sends them back, and the approved version still publishes", async () => {
    const { w, exec, jordan, id } = await scheduled();
    await w.ok(w.submit(jordan, id, { title: "Worse title" }, AT));
    await w.ok(
      sendBackBlogPost(
        w.db,
        { memberId: exec.id },
        { postId: id, note: "Keep the old one." },
      ),
    );
    await w.runJobsAt(AT_INSTANT);
    expect(await w.post(id)).toMatchObject({
      state: "published",
      title: "As approved",
    });
  });

  it("another time waits for approval, and the old one no longer publishes it", async () => {
    const { w, exec, jordan, id } = await scheduled();
    await w.ok(w.submit(jordan, id, {}, LATER));
    await w.runJobsAt(AT_INSTANT);
    expect((await w.post(id)).state).toBe("submitted");
    expect(await w.approve(exec, id)).toMatchObject({ state: "scheduled" });
    await w.runJobsAt(LATER_INSTANT);
    expect((await w.post(id)).state).toBe("published");
  });
});

describe("a published post's address", () => {
  it("is the editor's default, and emptying the field keeps it", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.draft(exec, {
      title: "Beach day",
      slug: "at-the-beach",
    });
    const access = (await loadAccess(w.db, exec.id))!;
    expect((await getEditorPost(w.db, access, id))!.liveSlug).toBeNull();
    await w.ok(w.publish(exec, id));
    await w.ok(w.publish(exec, id, { title: "Another title", slug: null }));
    expect((await w.post(id)).slug).toBe("at-the-beach");
    expect((await getEditorPost(w.db, access, id))!.liveSlug).toBe(
      "at-the-beach",
    );
  });
});

describe("an image the system admin deletes", () => {
  it("leaves its post and the chapter website, and the post can still be saved", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.draft(exec);
    const cover = await w.image(exec, id);
    await w.ok(
      w.publish(exec, id, {
        readers: "public",
        coverFileId: cover.id,
        coverDescription: "The beach",
      }),
    );
    expect(Object.keys((await w.post(id)).public_images)).toEqual([cover.id]);

    await w.ok(deleteStoredFiles(w.db, { fileIds: [cover.id], keys: [] }));
    expect(await w.post(id)).toMatchObject({
      cover_file_id: null,
      public_images: {},
    });
    const copies = await w.rows(
      "select id from stored_files where kind = 'blog-public' and belongs_to_type = 'blog-post' and deleted_at is null",
    );
    expect(copies).toEqual([]);
    await w.ok(w.publish(exec, id, { coverFileId: null }));
  });
});

describe("an editor still open on a draft that was published since", () => {
  it("neither deletes the post nor changes it by scheduling", async () => {
    const w = await world();
    const exec = await w.publisher();
    const as = { memberId: exec.id };
    const id = await w.draft(exec, { title: "Beach day" });
    await w.ok(w.publish(exec, id));

    const refused = { ok: false, error: "not-found" };
    expect(
      await deleteBlogPost(w.db, as, { postId: id, draft: true }),
    ).toMatchObject(refused);
    expect(
      await w.publish(exec, id, { title: "Later title" }, AT),
    ).toMatchObject(refused);
    expect(await w.post(id)).toMatchObject({
      state: "published",
      title: "Beach day",
    });

    await w.ok(deleteBlogPost(w.db, as, { postId: id }));
  });
});
