// Changes to a post that's already approved, and images deleted from under one.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { deleteStoredFiles } from "../../server/actions/stored-files.ts";
import {
  deleteBlogPost,
  publishBlogPost,
  restoreBlogVersion,
  saveBlogDraft,
  sendBackBlogPost,
  unpublishBlogPost,
} from "../../server/actions/blog.ts";
import {
  findBlogPosts,
  getBlogPost,
  getEditorPost,
  listVersions,
} from "../../server/blog/read.ts";
import type { BlogFields } from "../../lib/blog.ts";
import { pinClock } from "../../server/clock.ts";
import { outbox, scheduledJob } from "../../server/db/schema.ts";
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

it("a post given another time while its publishing is on its way still publishes at the new one", async () => {
  const w = await world();
  const exec = await w.publisher();
  const id = await w.draft(exec);
  await w.ok(w.publish(exec, id, {}, AT));
  // Its time came, and the delivery hasn't got to it yet.
  pinClock(new Date(AT_INSTANT));
  const key = `blog-publish:${id}`;
  await w.db
    .update(scheduledJob)
    .set({ queuedAt: new Date(AT_INSTANT) })
    .where(eq(scheduledJob.key, key));
  await w.db.insert(outbox).values({
    key: `job:${key}`,
    kind: "blog-publish",
    payload: { postId: id },
  });

  await w.ok(w.publish(exec, id, {}, LATER));
  await w.runQueued();
  expect((await w.post(id)).state).toBe("scheduled");
  await w.runJobsAt(LATER_INSTANT);
  expect((await w.post(id)).state).toBe("published");
});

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

const EMPTY: BlogFields = {
  title: "",
  coverFileId: null,
  coverDescription: "",
  categoryIds: [],
  tags: [],
  body: "",
  excerpt: "",
  readers: "members",
  slug: null,
  metaDescription: null,
  sharingImageFileId: null,
};

describe("one post open on two devices", () => {
  /** Both have the draft as it was first saved. */
  async function open() {
    const w = await world();
    const exec = await w.publisher();
    const as = { memberId: exec.id };
    const id = randomUUID();
    await w.ok(
      saveBlogDraft(w.db, as, {
        id,
        base: { savedAt: null, saves: [] },
        fields: { ...EMPTY, title: "First" },
      }),
    );
    const access = (await loadAccess(w.db, exec.id))!;
    const read = async () => (await getEditorPost(w.db, access, id))!;
    const start = await read();
    const send = (
      title: string,
      base: { savedAt: string | null; saves: string[] },
      saveId = randomUUID(),
    ) =>
      saveBlogDraft(w.db, as, {
        id,
        saveId,
        base,
        fields: { ...start.fields, title },
      });
    const titles = async () =>
      (
        await w.rows(
          `select fields->>'title' as title from blog_post_versions where post_id = '${id}'`,
        )
      ).map((r) => r.title as string);
    const base = { savedAt: start.savedAt, saves: [] as string[] };
    return { w, as, id, read, start, send, titles, base };
  }

  it.each([
    ["phone", "laptop"],
    ["laptop", "phone"],
  ])(
    "keeps the first save, from the %s, and the other's words as a version",
    async (one, two) => {
      const { w, as, id, read, send, titles, base } = await open();
      expect(await send(one, base)).toMatchObject({ data: { newer: false } });
      expect(await send(two, base)).toMatchObject({
        ok: true,
        data: { newer: true },
      });
      // Sent again, it's still refused, and kept once.
      expect(await send(two, base)).toMatchObject({ data: { newer: true } });
      const now = await read();
      expect(now.fields.title).toBe(one);
      expect((await titles()).sort()).toEqual(["First", one, two].sort());

      // The post's own copy leads, and the refused words are under it.
      const listed = (await listVersions(
        w.db,
        (await loadAccess(w.db, as.memberId))!,
        id,
      ))!;
      const byId = new Map(
        (
          await w.rows(
            "select id, fields->>'title' as title from blog_post_versions",
          )
        ).map((r) => [r.id, r.title]),
      );
      expect(listed.map((v) => byId.get(v.id))).toEqual([one, two, "First"]);

      const [mine] = await w.rows(
        `select id from blog_post_versions where fields->>'title' = '${two}'`,
      );
      const input = { postId: id, versionId: mine.id };
      expect(
        await restoreBlogVersion(w.db, as, { ...input, base }),
      ).toMatchObject({ data: { newer: true } });
      expect((await read()).fields.title).toBe(one);
      await w.ok(
        restoreBlogVersion(w.db, as, {
          ...input,
          base: { savedAt: now.savedAt, saves: [] },
        }),
      );
      expect((await read()).fields.title).toBe(two);
    },
  );

  it("doesn't take a device's own unanswered saves for someone else's", async () => {
    const { read, send, base } = await open();
    const [a, b] = [randomUUID(), randomUUID()];
    // It landed, and the answer was lost.
    await send("A", { ...base, saves: [a] }, a);
    expect(await send("A", { ...base, saves: [a] }, a)).toMatchObject({
      data: { newer: false },
    });
    expect(await send("B", { ...base, saves: [a, b] }, b)).toMatchObject({
      data: { newer: false },
    });
    expect((await read()).fields.title).toBe("B");
    // Someone else saves after that, so the next one is refused.
    const { savedAt } = await read();
    await send("Elsewhere", { savedAt, saves: [] });
    expect(await send("C", { ...base, saves: [a, b] })).toMatchObject({
      data: { newer: true },
    });
    expect((await read()).fields.title).toBe("Elsewhere");
  });

  it("doesn't publish from an older copy", async () => {
    const { w, as, id, read, start, send, base } = await open();
    await send("Newer", base);
    expect(
      await publishBlogPost(w.db, as, {
        id,
        base,
        fields: { ...start.fields, title: "Older" },
      }),
    ).toMatchObject({ ok: true, data: { state: "newer" } });
    expect(await read()).toMatchObject({
      state: "draft",
      fields: { title: "Newer" },
    });
  });

  it("doesn't make a deleted post again", async () => {
    const { w, as, id, start, send, base } = await open();
    await w.ok(deleteBlogPost(w.db, as, { postId: id }));
    expect(await send("Typed since", base)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(
      await publishBlogPost(w.db, as, { id, base, fields: start.fields }),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect(await w.rows("select id from blog_posts")).toEqual([]);
  });
});

describe("telling members about a post", () => {
  it("happens once when it's approved again too", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan);
    const approved = async () => {
      await w.ok(w.submit(jordan, id));
      return w.approve(exec, id);
    };
    expect(await approved()).toMatchObject({ state: "published", told: true });
    await w.ok(unpublishBlogPost(w.db, { memberId: exec.id }, { postId: id }));
    expect(await approved()).toMatchObject({ state: "published", told: false });
  });

  it("happens once, however often it's unpublished and published", async () => {
    const w = await world();
    const exec = await w.publisher();
    await w.member("Riley", "Reader");
    const id = await w.draft(exec);
    const published = () => w.ok(w.publish(exec, id));
    expect(await published()).toMatchObject({ state: "published", told: true });
    await w.ok(unpublishBlogPost(w.db, { memberId: exec.id }, { postId: id }));
    expect(await published()).toMatchObject({
      state: "published",
      told: false,
    });
  });
});
