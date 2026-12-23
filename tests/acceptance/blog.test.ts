// Acceptance tests for the chapter blog, server side: who may do what, approval,
// scheduling, versions, the feed, views, likes and comments, categories, search,
// notifications, former members and the switch. Vitest + PGlite. The public files
// and image copies are in blog-public.test.ts; the screens are in blog.spec.ts and
// blog.alone.spec.ts, and with the switch off in blog.switches-off.spec.ts.
//
// The interface these tests build to is described at the top of blog-world.ts.
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { hooks, load, textOf, useBlogWorld } from "./blog-world.ts";

const state = vi.hoisted(() => ({
  db: null as unknown,
  forbidDb: false,
  dbReads: 0,
  switchReads: 0,
  published: [] as { delaySeconds: number }[],
}));
vi.mock("../../server/db/index.ts", async (original) =>
  (await import("./blog-world.ts")).mockDb(state, await original()),
);
vi.mock("../../server/jobs/qstash.ts", async (original) =>
  (await import("./blog-world.ts")).mockQStash(state, await original()),
);
hooks(state);
const world = useBlogWorld(state);

describe("writing and who may do what", () => {
  it("Confirm any member can save a draft and submit it for approval without any permission", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan);
    expect((await w.post(id)).state).toBe("draft");
    await w.ok(w.submit(jordan, id));
    expect((await w.post(id)).state).toBe("submitted");
  });

  it("Confirm any member sees every published post, members only and public alike, and no draft of another's", async () => {
    const w = await world();
    const exec = await w.publisher();
    const reader = await w.member("Rae", "Reader");
    const inside = await w.published(exec, { title: "Inside" });
    const outside = await w.published(exec, {
      title: "Outside",
      readers: "public",
    });
    await w.draft(exec, { title: "Unfinished" });
    const found = await w.feed(reader);
    expect(found.ids.sort()).toEqual([inside, outside].sort());
    expect(found.total).toBe(2);
  });

  it("Confirm a draft saves before it has a title, a category or any words, and submitting it asks for each", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan, {
      title: "",
      body: "",
      categoryIds: [],
    });
    const r = await w.submit(jordan, id);
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    const said = JSON.stringify(r.fieldErrors);
    for (const message of [
      "Give the post a title.",
      "Choose at least one category.",
      "Write the post.",
    ]) {
      expect(said).toContain(message);
    }
    expect((await w.post(id)).state).toBe("draft");
  });

  it("Confirm a cover needs a description, a post takes at most two categories and eight tags of 24 characters, and tags are kept lower case", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const coverPost = await w.draft(jordan);
    const cover = await w.image(jordan, coverPost);
    const r = await w.submit(jordan, coverPost, {
      coverFileId: cover.id,
      coverDescription: "",
    });
    expect(JSON.stringify(r.fieldErrors)).toContain(
      "Describe the cover for members who use a screen reader.",
    );

    const categories = await w.categories();
    for (const bad of [
      { categoryIds: categories.slice(0, 3).map((c) => c.id) },
      { tags: Array.from({ length: 9 }, (_, i) => `tag${i}`) },
      { tags: ["x".repeat(25)] },
    ]) {
      const id = await w.draft(jordan);
      const refused = await w.submit(jordan, id, bad);
      expect(refused.ok, JSON.stringify(bad)).toBe(false);
      expect(refused.error).toBe("invalid-input");
      expect((await w.post(id)).state).toBe("draft");
    }

    const id = await w.draft(jordan);
    await w.ok(w.submit(jordan, id, { tags: ["Beach", "#Mission-Bay"] }));
    expect((await w.post(id)).tags).toEqual(["beach", "mission-bay"]);
  });

  it("Confirm a slug holds letters, numbers and dashes only, starts from the title and is never shared by two posts", async () => {
    const w = await world();
    const exec = await w.publisher();
    const first = await w.published(exec);
    const second = await w.published(exec);
    expect((await w.post(first)).slug).toBe("beach-cleanup-recap");
    expect((await w.post(second)).slug).toMatch(
      /^beach-cleanup-recap-[a-z0-9-]+$/,
    );

    const id = await w.draft(exec);
    const r = await w.publish(exec, id, {
      readers: "public",
      slug: "no spaces/here",
    });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.fieldErrors)).toContain(
      "Use letters, numbers and dashes.",
    );
  });

  it("Confirm a member without Publish blog posts is refused publishing, approving, sending back, featuring and every category change", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const own = await w.draft(jordan);
    const waiting = await w.draft(jordan);
    await w.ok(w.submit(jordan, waiting));
    const live = await w.published(exec);
    const [category] = await w.categories();
    const who = w.as(jordan);
    const categoryId = category!.id;
    const refusals = [
      await w.publish(jordan, own),
      await w.actions.approveBlogPost(w.db, who, { postId: waiting }),
      await w.actions.sendBackBlogPost(w.db, who, {
        postId: waiting,
        note: "No",
      }),
      await w.actions.unpublishBlogPost(w.db, who, { postId: live }),
      await w.actions.deleteBlogPost(w.db, who, { postId: live }),
      await w.actions.featureBlogPost(w.db, who, {
        postId: live,
        featured: true,
      }),
      await w.actions.addBlogCategory(w.db, who, { name: "Sneaky" }),
      await w.actions.renameBlogCategory(w.db, who, {
        categoryId,
        name: "Sneaky",
      }),
      await w.actions.moveBlogCategory(w.db, who, {
        categoryId,
        direction: "down",
      }),
      await w.actions.deleteBlogCategory(w.db, who, { categoryId }),
    ];
    for (const r of refusals)
      expect(r).toEqual({ ok: false, error: "forbidden" });
    expect((await w.post(own)).state).toBe("draft");
    expect((await w.post(waiting)).state).toBe("submitted");
    expect((await w.post(live)).state).toBe("published");
    expect((await w.categories()).map((c) => c.name)).not.toContain("Sneaky");
    expect(
      await w.actions.approveBlogPost(w.db, null, { postId: waiting }),
    ).toEqual({ ok: false, error: "not-signed-in" });
  });

  it("Confirm nobody can change, submit or delete another member's draft, not even a publisher changing its words", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const other = await w.member("Sam", "Ortiz");
    const id = await w.draft(jordan, { title: "Mine alone" });
    const fields = await w.fields({ title: "Taken over" });
    const base = await w.baseOf(id);
    for (const who of [other, exec]) {
      const r = await w.actions.saveBlogDraft(w.db, w.as(who), {
        id,
        fields,
        base,
      });
      expect(r.ok).toBe(false);
    }
    const submitted = await w.actions.submitBlogPost(w.db, w.as(other), {
      id,
      fields,
      base,
    });
    expect(submitted.ok).toBe(false);
    const deleted = await w.actions.deleteBlogPost(w.db, w.as(other), {
      postId: id,
    });
    expect(deleted.ok).toBe(false);
    expect((await w.post(id)).title).toBe("Mine alone");
    expect((await w.post(id)).state).toBe("draft");
  });

  it("Confirm the author can delete a saved draft for good, with its versions", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan);
    await w.ok(w.actions.deleteBlogPost(w.db, w.as(jordan), { postId: id }));
    expect(await w.rows("select 1 from blog_posts")).toHaveLength(0);
    expect(await w.rows("select 1 from blog_post_versions")).toHaveLength(0);
  });

  it("Confirm publishing is in the audit log under an action named for the blog", async () => {
    const w = await world();
    const exec = await w.publisher();
    await w.published(exec);
    const logged = await w.rows(
      "select action from audit_log where action like 'blog.%'",
    );
    expect(logged.length).toBeGreaterThanOrEqual(1);
  });
});

describe("Publish blog posts in the permission list and the starting roles", () => {
  it("Confirm Publish blog posts is listed under Telling people things and belongs to the executive board to start", async () => {
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const found = (
      PERMISSIONS as {
        name: string;
        label: string;
        heading: string;
        defaultHolders: string[];
      }[]
    ).find((p) => p.name === "publish-blog-posts")!;
    expect(found.label).toBe("Publish blog posts");
    expect(found.heading).toBe("Telling people things");
    expect(found.defaultHolders).toContain("executive-board");
    const { STARTING_ROLES } = await load("@root/server/setup.ts");
    const board = (
      STARTING_ROLES as { name: string; permissions: string[] }[]
    ).find((r) => r.name === "Executive board")!;
    expect(board.permissions).toContain("publish-blog-posts");
  });

  it("Confirm a chapter that already finished setup gets Publish blog posts in its Executive board role", async () => {
    const w = await world();
    const folder = path.join(import.meta.dirname, "../../drizzle");
    const statements = readdirSync(folder)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .flatMap((f) =>
        readFileSync(path.join(folder, f), "utf8").split(
          "--> statement-breakpoint",
        ),
      )
      .filter((s) => s.includes("publish-blog-posts"));
    expect(statements, "a migration gives publish-blog-posts").not.toEqual([]);
    await w.db.$client.query(
      "insert into roles (name) values ('Executive board') on conflict do nothing",
    );
    const [role] = await w.rows(
      "select id from roles where name = 'Executive board'",
    );
    await w.db.$client.query(
      "delete from role_permissions where permission = 'publish-blog-posts'",
    );
    for (const statement of statements) await w.db.$client.exec(statement);
    expect(
      await w.rows(
        "select 1 from role_permissions where role_id = $1 and permission = 'publish-blog-posts'",
        role!.id,
      ),
    ).toHaveLength(1);
  });

  it("Confirm a new database starts with the categories Recap, Service, Fellowship and Spotlight, in that order", async () => {
    const w = await world();
    expect((await w.categories()).map((c) => c.name)).toEqual([
      "Recap",
      "Service",
      "Fellowship",
      "Spotlight",
    ]);
  });
});

describe("approval", () => {
  it("Confirm approving publishes a submitted post and tells its author and the members", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const reader = await w.member("Rae", "Reader");
    const id = await w.draft(jordan);
    await w.ok(w.submit(jordan, id));
    await w.runQueued();

    const toPublisher = await w.notices(exec);
    expect(toPublisher.map((n) => textOf(n.parts))).toEqual([
      "Jordan Lee submitted Beach cleanup recap for approval.",
    ]);
    expect(toPublisher[0]!.href).toContain(id);
    expect(await w.notices(reader)).toEqual([]);

    await w.approve(exec, id);
    await w.runQueued();
    expect((await w.post(id)).state).toBe("published");
    expect((await w.notices(jordan)).map((n) => textOf(n.parts))).toEqual([
      "Your post Beach cleanup recap was published.",
    ]);
    expect((await w.notices(reader)).map((n) => textOf(n.parts))).toEqual([
      "New blog post: Beach cleanup recap by Jordan Lee.",
    ]);
  });

  it("Confirm a published post queues no email for a reader who hasn't turned it on, while the author's email is on", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const reader = await w.member("Rae", "Reader");
    const id = await w.draft(jordan);
    await w.ok(w.submit(jordan, id));
    await w.approve(exec, id);
    await w.runQueued();
    const emailed = await w.rows(
      "select n.member_id from outbox o join notifications n on n.id::text = o.payload->>'notificationId' where o.kind = 'notification-email'",
    );
    const to = emailed.map((r) => r.member_id);
    expect(to).toContain(jordan.id);
    expect(to).not.toContain(reader.id);
    expect(to).not.toContain(exec.id);
  });

  it("Confirm while a post or its changes wait for approval the author's saves are refused, so a publisher approves what they read", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan, { title: "As read" });
    await w.ok(w.submit(jordan, id));
    expect(await w.save(jordan, id, { title: "Swapped" })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.post(id)).title).toBe("As read");
    await w.approve(exec, id);

    await w.ok(w.save(jordan, id, { title: "Changes as read" }));
    await w.ok(w.submit(jordan, id));
    expect(await w.save(jordan, id, { title: "Swapped again" })).toEqual({
      ok: false,
      error: "forbidden",
    });
    await w.approve(exec, id);
    expect((await w.post(id)).title).toBe("Changes as read");
  });

  it("Confirm sending a post back needs a note, returns it to the author's drafts and tells them the note", async () => {
    const w = await world();
    const exec = await w.publisher("Diego", "Flores");
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan);
    await w.ok(w.submit(jordan, id));

    const empty = await w.actions.sendBackBlogPost(w.db, w.as(exec), {
      postId: id,
      note: "  ",
    });
    expect(empty.ok).toBe(false);
    expect(empty.error).toBe("invalid-input");
    expect((await w.post(id)).state).toBe("submitted");

    await w.ok(
      w.actions.sendBackBlogPost(w.db, w.as(exec), {
        postId: id,
        note: "Add who drove and the total hours.",
      }),
    );
    await w.runQueued();
    const after = await w.post(id);
    expect(after.state).toBe("draft");
    expect(after.sent_back_note).toBe("Add who drove and the total hours.");
    const [notice] = await w.notices(jordan);
    expect(textOf(notice!.parts)).toBe(
      'Diego Flores sent back Beach cleanup recap: "Add who drove and the total hours."',
    );
    expect(notice!.href).toBe(`/blog/${id}/edit`);
  });

  it("Confirm a non-publisher's edit leaves the published version as it was until a publisher approves it", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan, { title: "First title" });
    await w.ok(w.submit(jordan, id));
    await w.approve(exec, id);

    await w.ok(w.save(jordan, id, { title: "Second title" }));
    expect((await w.post(id)).title).toBe("First title");
    await w.ok(w.submit(jordan, id));
    expect((await w.post(id)).title).toBe("First title");
    expect((await w.post(id)).state).toBe("published");

    await w.approve(exec, id);
    const after = await w.post(id);
    expect(after.title).toBe("Second title");
    expect(after.edited_at).not.toBeNull();
    expect(after.pending_edit).toBeNull();
  });

  it("Confirm featuring a post replaces the one featured before, and stopping undoes it", async () => {
    const w = await world();
    const exec = await w.publisher();
    const first = await w.published(exec);
    const second = await w.published(exec);
    const feature = (postId: string, featured: boolean) =>
      w.ok(w.actions.featureBlogPost(w.db, w.as(exec), { postId, featured }));
    const featured = async () =>
      (
        await w.rows("select id from blog_posts where featured_at is not null")
      ).map((r) => r.id);
    await feature(first, true);
    await feature(second, true);
    expect(await featured()).toEqual([second]);
    await feature(second, false);
    expect(await featured()).toEqual([]);
  });
});

describe("scheduling", () => {
  // Times are the chapter's (UTC-8 on these days), then the same instant.
  const AT = "2027-02-12T09:15";
  const AT_INSTANT = "2027-02-12T17:15:00.000Z";
  const FAR = "2027-03-12T09:00";
  const jobFor = async (w: Awaited<ReturnType<typeof world>>, id: string) =>
    (await w.jobs()).filter((j) => j.key === `blog-publish:${id}`);

  it("Confirm a scheduled post is one scheduled_job row at its quarter hour, handed to QStash when due within 7 days", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.draft(exec);
    await w.ok(w.publish(exec, id, {}, AT));
    expect((await w.post(id)).state).toBe("scheduled");
    const jobs = await jobFor(w, id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.kind).toBe("blog-publish");
    expect(new Date(jobs[0]!.run_at).toISOString()).toBe(AT_INSTANT);
    const seconds = (Date.parse(AT_INSTANT) - w.now.getTime()) / 1000;
    expect(state.published.map((m) => m.delaySeconds)).toContain(seconds);
  });

  it("Confirm a time off the quarter hour is refused, and one more than 7 days off waits for the daily sweep", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.draft(exec);
    const off = await w.publish(exec, id, {}, "2027-02-12T09:20");
    expect(off.ok).toBe(false);
    expect(off.error).toBe("invalid-input");
    expect(await w.jobs()).toHaveLength(0);
    expect((await w.post(id)).state).toBe("draft");

    state.published.length = 0;
    await w.ok(w.publish(exec, id, {}, FAR));
    expect(await jobFor(w, id)).toHaveLength(1);
    expect(state.published.filter((m) => m.delaySeconds > 0)).toEqual([]);
  });

  it("Confirm a scheduled post publishes at its time and not before, and rescheduling or publishing now updates the same row", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.draft(exec);
    await w.ok(w.publish(exec, id, {}, AT));
    const [before] = await jobFor(w, id);
    await w.ok(w.publish(exec, id, {}, "2027-02-13T10:30"));
    const moved = await jobFor(w, id);
    expect(moved).toHaveLength(1);
    expect(moved[0]!.id).toBe(before!.id);

    await w.runJobsAt(AT_INSTANT);
    expect((await w.post(id)).state).toBe("scheduled");
    await w.runJobsAt("2027-02-13T18:30:00Z");
    expect((await w.post(id)).state).toBe("published");

    const now = await w.draft(exec);
    await w.ok(w.publish(exec, now, {}, "2027-02-20T09:00"));
    await w.ok(w.publish(exec, now));
    expect((await w.post(now)).state).toBe("published");
    expect((await jobFor(w, now)).length).toBeLessThanOrEqual(1);
    const first = (await w.post(now)).published_at;
    await w.runJobsAt("2027-02-20T17:00:00Z");
    expect((await w.post(now)).published_at).toEqual(first);
  });

  it("Confirm editing a scheduled post keeps the changes aside until they're published", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.draft(exec, { title: "As scheduled" });
    await w.ok(w.publish(exec, id, {}, AT));
    await w.ok(w.save(exec, id, { title: "Changed since" }));
    const waiting = await w.post(id);
    expect(waiting.title).toBe("As scheduled");
    expect(waiting.pending_edit.title).toBe("Changed since");
    await w.ok(w.publish(exec, id, {}, AT));
    expect((await w.post(id)).title).toBe("Changed since");
    expect(await jobFor(w, id)).toHaveLength(1);
  });

  it("Confirm a non-publisher's scheduled post publishes at its time only if approved by then, and otherwise when approved", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const early = await w.draft(jordan);
    await w.ok(w.submit(jordan, early, {}, AT));
    await w.approve(exec, early);
    expect((await w.post(early)).state).toBe("scheduled");
    await w.runJobsAt(AT_INSTANT);
    expect((await w.post(early)).state).toBe("published");

    w.pin("2027-02-10T20:00:00Z");
    const late = await w.draft(jordan);
    await w.ok(w.submit(jordan, late, {}, AT));
    await w.runJobsAt(AT_INSTANT);
    expect((await w.post(late)).state).toBe("submitted");
    await w.approve(exec, late);
    expect((await w.post(late)).state).toBe("published");
  });
});

describe("versions", () => {
  it("Confirm each save is a version, restoring one swaps the fields and keeps the current one as a version", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const id = randomUUID();
    const first = await w.ok(w.save(jordan, id, { title: "First title" }));
    await w.ok(w.save(jordan, id, { title: "Second title" }));
    const titles = async () =>
      (
        await w.rows(
          "select fields->>'title' as title from blog_post_versions where post_id = $1",
          id,
        )
      ).map((v) => v.title);
    expect(await titles()).toEqual(
      expect.arrayContaining(["First title", "Second title"]),
    );

    await w.ok(
      w.actions.restoreBlogVersion(w.db, w.as(jordan), {
        postId: id,
        versionId: first.versionId,
        base: await w.baseOf(id),
      }),
    );
    expect((await w.post(id)).title).toBe("First title");
    expect(await titles()).toContain("Second title");
  });

  it("Confirm versions are kept for 90 days after the post is published, then the daily sweep removes them", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.published(exec);
    const count = async () =>
      (await w.rows("select 1 from blog_post_versions")).length;
    expect(await count()).toBeGreaterThan(0);
    const after = (days: number) =>
      new Date(w.now.getTime() + days * 86_400_000).toISOString();
    await w.sweepAt(after(89));
    expect(await count()).toBeGreaterThan(0);
    await w.sweepAt(after(91));
    expect(await count()).toBe(0);
    expect((await w.post(id)).state).toBe("published");
  });
});

describe("saving from a copy that's behind", () => {
  type World = Awaited<ReturnType<typeof world>>;
  /** Each save happens a minute after the one before. */
  const later = (w: World, minutes: number) =>
    w.pin(new Date(w.now.getTime() + minutes * 60_000).toISOString());
  const versionId = async (w: World, id: string, title: string) =>
    (
      await w.rows(
        "select id from blog_post_versions where post_id = $1 and fields->>'title' = $2",
        id,
        title,
      )
    )[0]?.id as string | undefined;
  /** A post two devices have both read, then saved from one of them. */
  const behind = async (w: World, who: { id: string }) => {
    const id = await w.draft(who, { title: "As both read it" });
    const stale = await w.baseOf(id);
    later(w, 1);
    await w.ok(w.save(who, id, { title: "Saved first" }));
    later(w, 2);
    return { id, stale };
  };

  it.each([
    ["From the phone", "From the laptop"],
    ["From the laptop", "From the phone"],
  ])(
    "Confirm when two devices save from the same copy, %s then %s, the first is kept and the second's words can be restored",
    async (first, second) => {
      const w = await world();
      const jordan = await w.member("Jordan", "Lee");
      const id = await w.draft(jordan, { title: "As both read it" });
      const base = await w.baseOf(id);
      later(w, 1);
      const taken = await w.ok(w.save(jordan, id, { title: first }, { base }));
      expect(taken.newer).toBe(false);
      later(w, 2);
      const refused = await w.ok(
        w.save(jordan, id, { title: second }, { base }),
      );
      expect(refused.newer).toBe(true);
      expect((await w.post(id)).title).toBe(first);

      const kept = await versionId(w, id, second);
      expect(kept, "the refused words are in Version history").toBeTruthy();
      later(w, 3);
      const restored = await w.ok(
        w.actions.restoreBlogVersion(w.db, w.as(jordan), {
          postId: id,
          versionId: kept,
          base: await w.baseOf(id),
        }),
      );
      expect(restored.newer).toBe(false);
      expect((await w.post(id)).title).toBe(second);
    },
  );

  it("Confirm a save sent again with the same id after it landed isn't a conflict", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan, { title: "As read" });
    const from = { base: await w.baseOf(id), saveId: randomUUID() };
    later(w, 1);
    await w.ok(w.save(jordan, id, { title: "Sent twice" }, from));
    later(w, 2);
    const again = await w.ok(w.save(jordan, id, { title: "Sent twice" }, from));
    expect(again.newer).toBe(false);
    expect((await w.post(id)).title).toBe("Sent twice");
  });

  it("Confirm a next save that lists the save it never heard back from is taken", async () => {
    const w = await world();
    // A real clock, as in use, where no two moments are the same.
    (await load("@root/server/clock.ts")).unpinClock();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan, { title: "As read" });
    const base = await w.baseOf(id);
    const saveId = randomUUID();
    await w.ok(w.save(jordan, id, { title: "Unheard" }, { base, saveId }));
    const next = await w.ok(
      w.save(
        jordan,
        id,
        { title: "Typed on" },
        { base: { ...base, saves: [saveId] } },
      ),
    );
    expect(next.newer).toBe(false);
    expect((await w.post(id)).title).toBe("Typed on");
  });

  it("Confirm listing its own unheard save doesn't let an editor write over a later save from elsewhere", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const id = await w.draft(jordan, { title: "As read" });
    const base = await w.baseOf(id);
    const saveId = randomUUID();
    later(w, 1);
    await w.ok(w.save(jordan, id, { title: "Unheard" }, { base, saveId }));
    later(w, 2);
    await w.ok(w.save(jordan, id, { title: "From elsewhere" }));
    later(w, 3);
    const stale = await w.ok(
      w.save(
        jordan,
        id,
        { title: "Typed on" },
        { base: { ...base, saves: [saveId] } },
      ),
    );
    expect(stale.newer).toBe(true);
    expect((await w.post(id)).title).toBe("From elsewhere");
  });

  it("Confirm publishing from an older copy is refused and the words are kept as a version", async () => {
    const w = await world();
    const exec = await w.publisher();
    const { id, stale } = await behind(w, exec);
    const r = await w.ok(
      w.publish(exec, id, { title: "Too late" }, null, { base: stale }),
    );
    expect(r.state).toBe("newer");
    expect(await w.post(id)).toMatchObject({
      state: "draft",
      title: "Saved first",
    });
    expect(await versionId(w, id, "Too late")).toBeTruthy();
  });

  it("Confirm submitting from an older copy is refused and the words are kept as a version", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const { id, stale } = await behind(w, jordan);
    const r = await w.ok(
      w.submit(jordan, id, { title: "Too late" }, null, { base: stale }),
    );
    expect(r.newer).toBe(true);
    expect(await w.post(id)).toMatchObject({
      state: "draft",
      title: "Saved first",
    });
    expect(await versionId(w, id, "Too late")).toBeTruthy();
  });

  it("Confirm restoring a version from an older copy is refused and changes nothing", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const { id, stale } = await behind(w, jordan);
    const r = await w.ok(
      w.actions.restoreBlogVersion(w.db, w.as(jordan), {
        postId: id,
        versionId: await versionId(w, id, "As both read it"),
        base: stale,
      }),
    );
    expect(r.newer).toBe(true);
    expect((await w.post(id)).title).toBe("Saved first");
  });
});

describe("the feed", () => {
  it("Confirm the feed gives 20 posts at a time, newest first, then the rest", async () => {
    const w = await world();
    const exec = await w.publisher();
    const ids: string[] = [];
    for (let i = 0; i < 23; i++) {
      w.pin(new Date(w.now.getTime() + i * 60_000).toISOString());
      ids.unshift(await w.published(exec, { title: `Post ${i}` }));
    }
    const first = await w.feed(exec);
    expect(first.ids).toEqual(ids.slice(0, 20));
    expect(first.total).toBe(23);
    expect(first.next).toBeTruthy();
    const second = await w.feed(exec, { after: first.next });
    expect(second.ids).toEqual(ids.slice(20));
    expect(second.next).toBeFalsy();
  });

  it("Confirm search, the filters and the sorts narrow and reorder the feed", async () => {
    const w = await world();
    const exec = await w.publisher("Diego", "Flores");
    const jordan = await w.member("Jordan", "Lee");
    const [, service] = await w.categories();
    const older = await w.published(exec, {
      title: "Zebra crossing",
      categoryIds: [service!.id],
      tags: ["streets"],
      readers: "public",
    });
    w.pin("2027-03-05T20:00:00Z");
    const newer = await w.draft(jordan, { title: "Quiet night" });
    await w.ok(w.submit(jordan, newer));
    await w.approve(exec, newer);
    await w.ok(w.actions.viewBlogPost(w.db, w.as(jordan), { postId: older }));
    const found = async (query: Record<string, unknown>) =>
      (await w.feed(jordan, query)).ids;

    expect(await found({})).toEqual([newer, older]);
    expect(await found({ sort: "oldest" })).toEqual([older, newer]);
    expect(await found({ sort: "most-read" })).toEqual([older, newer]);
    expect(await found({ q: "zebra" })).toEqual([older]);
    expect(await found({ q: "Jordan" })).toEqual([newer]);
    expect(await found({ categoryId: service!.id })).toEqual([older]);
    expect(await found({ tag: "streets" })).toEqual([older]);
    expect(await found({ authorId: jordan.id })).toEqual([newer]);
    expect(await found({ readers: "public" })).toEqual([older]);
    expect(await found({ month: "2027-03" })).toEqual([newer]);
    expect(await found({ from: "2027-02-01", to: "2027-02-28" })).toEqual([
      older,
    ]);
  });
});

describe("views, likes and comments", () => {
  it("Confirm a member who opens a published post counts once however often they return", async () => {
    const w = await world();
    const exec = await w.publisher();
    const a = await w.member("Rae", "Reader");
    const b = await w.member("Sam", "Ortiz");
    const id = await w.published(exec);
    for (const who of [a, a, b, a]) {
      await w.ok(w.actions.viewBlogPost(w.db, w.as(who), { postId: id }));
    }
    expect(await w.rows("select 1 from blog_post_views")).toHaveLength(2);
  });

  it("Confirm liking a post or comment counts each member once and unliking takes it back", async () => {
    const w = await world();
    const exec = await w.publisher();
    const a = await w.member("Rae", "Reader");
    const id = await w.published(exec);
    const commentId = await w.comment(a, id, "Great day.");
    const like = async (liked: boolean) => {
      await w.ok(w.actions.likeBlogPost(w.db, w.as(a), { postId: id, liked }));
      await w.ok(
        w.actions.likeBlogComment(w.db, w.as(a), { commentId, liked }),
      );
    };
    await like(true);
    await like(true);
    expect(await w.rows("select 1 from blog_likes")).toHaveLength(1);
    expect(await w.rows("select 1 from blog_comment_likes")).toHaveLength(1);
    await like(false);
    expect(await w.rows("select 1 from blog_likes")).toHaveLength(0);
    expect(await w.rows("select 1 from blog_comment_likes")).toHaveLength(0);
  });

  it("Confirm replies go one level deep, a reply to a reply sits under the first comment", async () => {
    const w = await world();
    const exec = await w.publisher();
    const a = await w.member("Rae", "Reader");
    const id = await w.published(exec);
    const top = await w.comment(a, id, "Top");
    const reply = await w.comment(a, id, "Reply one", top);
    const second = await w.comment(a, id, "Reply two", reply);
    const [row] = await w.rows(
      "select parent_id from blog_comments where id = $1",
      second,
    );
    expect(row!.parent_id).toBe(top);
  });

  it("Confirm a comment is deleted with its replies by its writer, the post's author or a publisher, and by nobody else", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const a = await w.member("Rae", "Reader");
    const other = await w.member("Sam", "Ortiz");
    const id = await w.draft(jordan);
    await w.ok(w.submit(jordan, id));
    await w.approve(exec, id);

    for (const who of [a, jordan, exec]) {
      const top = await w.comment(a, id, "Top");
      await w.comment(other, id, "Reply", top);
      expect(
        await w.actions.deleteBlogComment(w.db, w.as(other), {
          commentId: top,
        }),
      ).toEqual({ ok: false, error: "forbidden" });
      await w.ok(
        w.actions.deleteBlogComment(w.db, w.as(who), { commentId: top }),
      );
      expect(await w.rows("select 1 from blog_comments")).toHaveLength(0);
    }
  });

  it("Confirm the author or a publisher can turn comments off, which keeps existing comments and takes no new ones", async () => {
    const w = await world();
    const exec = await w.publisher();
    const a = await w.member("Rae", "Reader");
    const id = await w.published(exec);
    await w.comment(a, id, "Before");
    expect(
      await w.actions.setBlogComments(w.db, w.as(a), { postId: id, off: true }),
    ).toEqual({ ok: false, error: "forbidden" });
    await w.ok(
      w.actions.setBlogComments(w.db, w.as(exec), { postId: id, off: true }),
    );
    const refused = await w.actions.addBlogComment(w.db, w.as(a), {
      id: randomUUID(),
      postId: id,
      parentId: null,
      text: "After",
    });
    expect(refused.ok).toBe(false);
    expect(await w.rows("select 1 from blog_comments")).toHaveLength(1);
  });

  it("Confirm nobody can like, comment on or count a view of another member's draft", async () => {
    const w = await world();
    const jordan = await w.member("Jordan", "Lee");
    const other = await w.member("Sam", "Ortiz");
    const id = await w.draft(jordan);
    for (const r of [
      await w.actions.likeBlogPost(w.db, w.as(other), {
        postId: id,
        liked: true,
      }),
      await w.actions.addBlogComment(w.db, w.as(other), {
        id: randomUUID(),
        postId: id,
        parentId: null,
        text: "Hi",
      }),
      await w.actions.viewBlogPost(w.db, w.as(other), { postId: id }),
    ]) {
      expect(r.ok).toBe(false);
    }
    expect(await w.rows("select 1 from blog_likes")).toHaveLength(0);
    expect(await w.rows("select 1 from blog_comments")).toHaveLength(0);
    expect(await w.rows("select 1 from blog_post_views")).toHaveLength(0);
  });
});

describe("categories", () => {
  it("Confirm a category name is required, at most 24 characters and never a duplicate", async () => {
    const w = await world();
    const exec = await w.publisher();
    const add = (name: string) =>
      w.actions.addBlogCategory(w.db, w.as(exec), { name });
    for (const [name, message] of [
      ["", "Give the category a name."],
      ["x".repeat(25), "Keep it to 24 characters or fewer."],
      ["recap", "There's already a category called Recap."],
    ] as const) {
      const r = await add(name);
      expect(r.ok, name).toBe(false);
      expect(JSON.stringify(r.fieldErrors)).toContain(message);
    }
    await w.ok(add("x".repeat(24)));
    const service = (await w.categories()).find((c) => c.name === "Service")!;
    const r = await w.actions.renameBlogCategory(w.db, w.as(exec), {
      categoryId: service.id,
      name: "Recap",
    });
    expect(JSON.stringify(r.fieldErrors)).toContain(
      "There's already a category called Recap.",
    );
  });

  it("Confirm a new category goes last and each can be moved up and down", async () => {
    const w = await world();
    const exec = await w.publisher();
    await w.ok(w.actions.addBlogCategory(w.db, w.as(exec), { name: "Alumni" }));
    const names = async () => (await w.categories()).map((c) => c.name);
    expect((await names()).at(-1)).toBe("Alumni");
    const categoryId = (await w.categories()).at(-1)!.id;
    const move = (direction: string) =>
      w.ok(
        w.actions.moveBlogCategory(w.db, w.as(exec), {
          categoryId,
          direction,
        }),
      );
    await move("up");
    expect((await names()).at(-2)).toBe("Alumni");
    await move("down");
    expect((await names()).at(-1)).toBe("Alumni");
  });

  it("Confirm deleting a category that posts use keeps the posts and their other category", async () => {
    const w = await world();
    const exec = await w.publisher();
    const [recap, service] = await w.categories();
    const id = await w.published(exec, {
      categoryIds: [recap!.id, service!.id],
    });
    await w.ok(
      w.actions.deleteBlogCategory(w.db, w.as(exec), {
        categoryId: recap!.id,
      }),
    );
    expect((await w.categories()).map((c) => c.id)).not.toContain(recap!.id);
    expect(await w.rows("select 1 from blog_post_categories")).toHaveLength(1);
    expect((await w.post(id)).state).toBe("published");
  });
});

describe("search", () => {
  it("Confirm another member's draft containing budget gives no result and no count, for a member and for a publisher", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const other = await w.member("Sam", "Ortiz");
    await w.draft(jordan, {
      title: "Budget notes",
      body: "<p>The budget vote.</p>",
    });
    for (const who of [other, exec]) {
      expect(await w.search(who, "budget")).toEqual({ total: 0, labels: [] });
      expect((await w.feed(who, { q: "budget" })).total).toBe(0);
    }
    expect(await w.search(jordan, "budget")).toEqual({
      total: 1,
      labels: ["Budget notes"],
    });
  });

  it("Confirm submitted, scheduled and unpublished posts stay out of other members' results, and a publisher finds the waiting one", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const other = await w.member("Sam", "Ortiz");

    const submitted = await w.draft(jordan, { title: "Budget submitted" });
    await w.ok(w.submit(jordan, submitted));
    const scheduled = await w.draft(exec, { title: "Budget scheduled" });
    await w.ok(w.publish(exec, scheduled, {}, "2027-03-12T09:00"));
    const gone = await w.draft(jordan, { title: "Budget unpublished" });
    await w.ok(w.submit(jordan, gone));
    await w.approve(exec, gone);
    await w.ok(w.actions.unpublishBlogPost(w.db, w.as(exec), { postId: gone }));
    await w.published(exec, { title: "Budget published" });

    expect(await w.search(other, "budget")).toEqual({
      total: 1,
      labels: ["Budget published"],
    });
    const seen = await w.search(exec, "budget");
    expect(seen.labels).toContain("Budget submitted");
    expect(seen.labels).not.toContain("Budget unpublished");
  });

  it("Confirm Blog posts is off in Search to start", async () => {
    const { SEARCH_TYPES, DEFAULT_TYPES } = await load(
      "@root/server/search.ts",
    );
    expect(SEARCH_TYPES).toContain("blog-posts");
    expect(DEFAULT_TYPES).not.toContain("blog-posts");
  });
});

describe("former members", () => {
  it("Confirm deleting an account keeps the member's published posts and comments and deletes their drafts and waiting posts", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const live = await w.draft(jordan, { title: "Stays" });
    await w.ok(w.submit(jordan, live));
    await w.approve(exec, live);
    await w.comment(jordan, live, "My comment");
    await w.draft(jordan, { title: "A draft" });
    const waiting = await w.draft(jordan, { title: "Waiting" });
    await w.ok(w.submit(jordan, waiting));

    await w.deleteAccount(jordan);
    expect(
      (await w.rows("select title from blog_posts")).map((r) => r.title),
    ).toEqual(["Stays"]);
    expect(await w.rows("select 1 from blog_comments")).toHaveLength(1);
    expect((await w.feed(exec)).ids).toEqual([live]);
    expect(
      (await w.feed(exec, { q: "Jordan" })).total,
      "the old name finds nothing",
    ).toBe(0);
  });
});

describe("the blog switch", () => {
  it("Confirm the blog switch covers the Blog, its settings page and no public file address", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    const id = randomUUID();
    for (const p of [
      "/blog",
      "/blog/new",
      `/blog/${id}`,
      `/blog/${id}/edit`,
      `/blog/authors/${id}`,
      "/settings/chapter/blog",
    ]) {
      expect(featureForPath(p), p).toBe("blog");
    }
    for (const p of [
      "/blog-public/feed.xml",
      "/blog-public/posts.json",
      "/blog-public/media/abc.webp",
    ]) {
      expect(featureForPath(p), p).toBeNull();
    }
  });

  it("Confirm the blog's notification kinds are listed only while the blog is on, even for a publisher", async () => {
    const w = await world();
    const { shownKinds } = await load(
      "@root/server/notifications/preferences.ts",
    );
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const writer = await w.member();
    const exec = await w.publisher();
    const listed = async (memberId: string): Promise<string[]> =>
      (await shownKinds(w.db, await loadAccess(w.db, memberId)))
        .filter((id: string) => id.includes("blog"))
        .sort();
    const everyones = ["blog-post", "own-blog-post"];
    const publishers = ["blog-post", "blog-post-to-approve", "own-blog-post"];

    await w.switchBlog("everyone");
    expect(await listed(writer.id)).toEqual(everyones);
    expect(await listed(exec.id)).toEqual(publishers);
    await w.switchBlog("off");
    expect(await listed(writer.id)).toEqual([]);
    expect(await listed(exec.id)).toEqual([]);
    await w.switchBlog("everyone");
    expect(await listed(exec.id)).toEqual(publishers);
  });

  it("Confirm every blog action answers not found while the blog switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.published(exec);
    const [category] = await w.categories();
    const categoryId = category!.id;
    const admin = await w.admin();
    await w.switchBlog("off");
    const who = w.as(admin);
    const fields = await w.fields({ title: "Off" });
    const base = await w.baseOf(id);
    const calls: [string, Record<string, unknown>][] = [
      ["saveBlogDraft", { id: randomUUID(), fields, base }],
      ["publishBlogPost", { id, fields, base }],
      ["submitBlogPost", { id, fields, base }],
      ["approveBlogPost", { postId: id }],
      ["sendBackBlogPost", { postId: id, note: "No" }],
      ["unpublishBlogPost", { postId: id }],
      ["deleteBlogPost", { postId: id }],
      ["featureBlogPost", { postId: id, featured: true }],
      ["setBlogComments", { postId: id, off: true }],
      ["restoreBlogVersion", { postId: id, versionId: randomUUID(), base }],
      ["likeBlogPost", { postId: id, liked: true }],
      ["likeBlogComment", { commentId: randomUUID(), liked: true }],
      [
        "addBlogComment",
        { id: randomUUID(), postId: id, parentId: null, text: "Hi" },
      ],
      ["deleteBlogComment", { commentId: randomUUID() }],
      ["viewBlogPost", { postId: id }],
      ["addBlogCategory", { name: "Off" }],
      ["renameBlogCategory", { categoryId, name: "Off" }],
      ["moveBlogCategory", { categoryId, direction: "down" }],
      ["deleteBlogCategory", { categoryId }],
    ];
    for (const [name, input] of calls) {
      expect(await w.actions[name](w.db, who, input), name).toEqual({
        ok: false,
        error: "not-found",
      });
    }
    expect((await w.post(id)).state).toBe("published");
    expect((await w.search(exec, "recap")).total).toBe(0);
  });
});

describe("titles in the audit log", () => {
  // Anyone who reads the audit log sees these, so only a title every member can
  // already read may be in one.
  const UNNAMED = "A blog draft";
  // One word of the unread title, also looked for as it would be in an address.
  const SECRET = "zanzibar";
  const HIDDEN = "Zanzibar surprise gala";
  const PUBLIC = "Harbor day recap";
  const LATER = "2027-02-12T09:00";

  async function logWorld() {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const blogRows = () =>
      w.rows("select * from audit_log where action like 'blog.%'");
    /** The record name of the one entry this makes about the post. */
    const named = async (postId: string, act: () => Promise<unknown>) => {
      const before = new Set((await blogRows()).map((r) => r.id));
      await act();
      const made = (await blogRows()).filter((r) => !before.has(r.id));
      expect(
        made.map((r) => r.record_id),
        "one entry, with the post's id",
      ).toEqual([postId]);
      return made[0]!.record_name as string;
    };
    /** Every row of the log that has the unread title anywhere in it. */
    const leaks = async () =>
      (await w.rows("select * from audit_log")).filter((r) =>
        JSON.stringify(r).toLowerCase().includes(SECRET),
      );
    const act = (who: { id: string }) => {
      const as = w.as(who);
      return {
        start: (id: string, title: string) => w.ok(w.save(who, id, { title })),
        submit: (id: string, over = {}, at: string | null = null) =>
          w.ok(w.submit(who, id, over, at)),
        publish: (id: string, over = {}, at: string | null = null) =>
          w.ok(w.publish(who, id, over, at)),
        approve: (postId: string) => w.approve(who, postId),
        sendBack: (postId: string) =>
          w.ok(
            w.actions.sendBackBlogPost(w.db, as, {
              postId,
              note: "Add the date.",
            }),
          ),
        unpublish: (postId: string) =>
          w.ok(w.actions.unpublishBlogPost(w.db, as, { postId })),
        remove: (postId: string) =>
          w.ok(w.actions.deleteBlogPost(w.db, as, { postId })),
        comments: (postId: string, off: boolean) =>
          w.ok(w.actions.setBlogComments(w.db, as, { postId, off })),
        /** Restores a version that was saved with this title. */
        restore: async (postId: string, title: string) => {
          const [version] = await w.rows(
            "select id from blog_post_versions where post_id = $1 and fields->>'title' = $2 limit 1",
            postId,
            title,
          );
          await w.ok(
            w.actions.restoreBlogVersion(w.db, as, {
              postId,
              versionId: version!.id,
              base: await w.baseOf(postId),
            }),
          );
        },
      };
    };
    return { ...w, exec, jordan, named, leaks, act, blogRows };
  }

  it("Confirm nothing done to a post that was never published puts its title in the audit log", async () => {
    const w = await logWorld();
    const author = w.act(w.jordan);
    const boss = w.act(w.exec);
    const id = randomUUID();
    const unnamed = async (
      what: string,
      postId: string,
      act: () => Promise<unknown>,
    ) => expect(await w.named(postId, act), what).toBe(UNNAMED);

    await unnamed("starting a draft", id, () => author.start(id, HIDDEN));
    await w.ok(w.save(w.jordan, id, { title: `${HIDDEN} two` }));
    await unnamed("restoring a version", id, () => author.restore(id, HIDDEN));
    await unnamed("turning comments off", id, () => author.comments(id, true));
    await unnamed("turning comments on", id, () => author.comments(id, false));
    await unnamed("submitting", id, () => author.submit(id));
    await unnamed("sending back", id, () => boss.sendBack(id));
    await unnamed("submitting for later", id, () =>
      author.submit(id, {}, LATER),
    );
    await unnamed("approving for later", id, () => boss.approve(id));
    expect((await w.post(id)).state).toBe("scheduled");
    await unnamed("submitting an edit to a scheduled post", id, () =>
      author.submit(id, { title: `${HIDDEN} three` }, LATER),
    );
    await unnamed("approving that edit", id, () => boss.approve(id));
    await unnamed("deleting a scheduled post", id, () => author.remove(id));

    const own = randomUUID();
    await unnamed("a publisher starting a draft", own, () =>
      boss.start(own, HIDDEN),
    );
    await unnamed("scheduling", own, () => boss.publish(own, {}, LATER));
    expect((await w.post(own)).state).toBe("scheduled");

    const draft = randomUUID();
    await author.start(draft, HIDDEN);
    await unnamed("deleting a draft", draft, () => author.remove(draft));

    expect(await w.leaks()).toEqual([]);
  });

  it("Confirm publishing, featuring, liking, commenting on, opening and deleting a published post name its title", async () => {
    const w = await logWorld();
    const boss = w.act(w.exec);
    const named = async (
      what: string,
      postId: string,
      act: () => Promise<unknown>,
    ) => expect(await w.named(postId, act), what).toBe(PUBLIC);

    const approved = randomUUID();
    await w.act(w.jordan).start(approved, PUBLIC);
    await w.act(w.jordan).submit(approved);
    await named("approving to publish now", approved, () =>
      boss.approve(approved),
    );

    const id = randomUUID();
    await boss.start(id, PUBLIC);
    await named("publishing", id, () => boss.publish(id));
    const reader = w.as(w.jordan);
    await named("featuring", id, () =>
      w.ok(
        w.actions.featureBlogPost(w.db, w.as(w.exec), {
          postId: id,
          featured: true,
        }),
      ),
    );
    await named("liking", id, () =>
      w.ok(w.actions.likeBlogPost(w.db, reader, { postId: id, liked: true })),
    );
    await named("commenting", id, () => w.comment(w.jordan, id, "Great day."));
    await named("opening", id, () =>
      w.ok(w.actions.viewBlogPost(w.db, reader, { postId: id })),
    );
    await named("deleting", id, () => boss.remove(id));
  });

  it("Confirm a published post with a new title waiting is named by the title members see until the new one is approved", async () => {
    const w = await logWorld();
    const author = w.act(w.jordan);
    const boss = w.act(w.exec);
    const id = randomUUID();
    await author.start(id, PUBLIC);
    await author.submit(id);
    await boss.approve(id);
    const stillPublic = async (what: string, act: () => Promise<unknown>) =>
      expect(await w.named(id, act), what).toBe(PUBLIC);

    await stillPublic("submitting the edit", () =>
      author.submit(id, { title: HIDDEN }),
    );
    await stillPublic("sending it back", () => boss.sendBack(id));
    await stillPublic("restoring the old version", () =>
      author.restore(id, PUBLIC),
    );
    await stillPublic("restoring the new version", () =>
      author.restore(id, HIDDEN),
    );
    await stillPublic("turning comments off", () => author.comments(id, true));
    await stillPublic("submitting it again", () =>
      author.submit(id, { title: HIDDEN }),
    );
    expect(await w.leaks()).toEqual([]);

    expect(await w.named(id, () => boss.approve(id)), "approving it").toBe(
      HIDDEN,
    );
  });

  it("Confirm unpublishing names the title that was public until then, and the draft's later title isn't logged", async () => {
    const w = await logWorld();
    const author = w.act(w.jordan);
    const boss = w.act(w.exec);
    const id = randomUUID();
    await author.start(id, PUBLIC);
    await author.submit(id);
    await boss.approve(id);
    await author.submit(id, { title: HIDDEN });

    expect(await w.named(id, () => boss.unpublish(id))).toBe(PUBLIC);
    const logged = (await w.blogRows()).length;
    await w.ok(w.save(w.jordan, id, { title: `${HIDDEN} rewritten` }));
    expect((await w.blogRows()).length, "a save isn't logged").toBe(logged);
    expect(await w.named(id, () => author.comments(id, true))).toBe(UNNAMED);
    expect(await w.leaks()).toEqual([]);
  });
});

describe("former members' likes and opens", () => {
  it("Confirm deleting an account deletes the member's own likes and opens, keeps what others left on their published posts, and keeps the audit entries", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    const theirs = await w.published(exec, { title: "By the publisher" });
    const own = await w.draft(jordan, { title: "By Jordan" });
    await w.ok(w.submit(jordan, own));
    await w.approve(exec, own);
    for (const [who, postId] of [
      [jordan, theirs],
      [exec, own],
    ] as const) {
      const as = w.as(who);
      await w.ok(w.actions.likeBlogPost(w.db, as, { postId, liked: true }));
      await w.ok(w.actions.viewBlogPost(w.db, as, { postId }));
    }
    const commentId = await w.comment(exec, theirs, "See you there.");
    await w.ok(
      w.actions.likeBlogComment(w.db, w.as(jordan), { commentId, liked: true }),
    );

    const left = async () => ({
      likes: await w.rows("select post_id, member_id from blog_likes"),
      opens: await w.rows("select post_id, member_id from blog_post_views"),
      commentLikes: await w.rows("select member_id from blog_comment_likes"),
    });
    // What Jordan did, as the audit log has it.
    const logged = () =>
      w.rows(
        "select summary from audit_log where actor_member_id = $1 and action like 'blog.%' and (summary like 'Liked%' or summary like 'Opened a blog post%') order by summary",
        jordan.id,
      );
    const before = await left();
    expect(before.likes).toHaveLength(2);
    expect(before.opens).toHaveLength(2);
    expect(before.commentLikes).toHaveLength(1);
    const entries = await logged();
    // The like of the post, the like of the comment and the open.
    expect(entries).toHaveLength(3);

    await w.deleteAccount(jordan);

    const byOthers = [{ post_id: own, member_id: exec.id }];
    expect(await left()).toEqual({
      likes: byOthers,
      opens: byOthers,
      commentLikes: [],
    });
    expect(await logged()).toEqual(entries);
  });
});
