// Acceptance tests for the blog's public files: the RSS feed, the list of public
// posts, the public copies of their images, and the three routes that serve
// them without a database query. Vitest + PGlite + the fake R2. The routes are
// app/blog-public/{feed.xml,posts.json,media/[name]}/route.ts, each with a GET.
//
// Assumed in posts.json: a top-level array, empty when nothing is public, of
//   { id, title, excerpt, body, coverImage, coverAlt, categories: string[],
//     tags: string[], author: string, date, editedDate, readTime, link, slug,
//     metaDescription, socialImage }
// with coverImage and socialImage as whole addresses (the chapter website is on
// another origin). The rest of the interface is at the top of blog-world.ts.
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { hooks, load, useBlogWorld } from "./blog-world.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */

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
vi.mock("../../server/features/check.ts", async (original) => {
  const real = await original<Record<string, (...a: unknown[]) => unknown>>();
  return {
    ...real,
    isOn: (...args: unknown[]) => {
      state.switchReads += 1;
      return real.isOn!(...args);
    },
  };
});
hooks(state);
const world = useBlogWorld(state);

const FEED_KEY = "blog-public/feed.xml";
const LIST_KEY = "blog-public/posts.json";
const NAME = /^[A-Za-z0-9_-]{22,}\.(jpg|png|webp|gif|avif)$/;

type World = Awaited<ReturnType<typeof world>>;

/** Calls a public route the way Next does, with the database out of reach. */
async function get(route: "feed.xml" | "posts.json" | "media", name?: string) {
  const file =
    route === "media"
      ? "@root/app/blog-public/media/[name]/route.ts"
      : `@root/app/blog-public/${route}/route.ts`;
  const { GET } = await load(file);
  const url = `https://hq.example.test/blog-public/${route}${
    name === undefined ? "" : `/${encodeURIComponent(name)}`
  }`;
  state.forbidDb = true;
  state.dbReads = 0;
  state.switchReads = 0;
  try {
    const response: Response = await GET(new Request(url), {
      params: Promise.resolve(name === undefined ? {} : { name }),
    });
    expect(state.dbReads, `${url} read the database`).toBe(0);
    expect(state.switchReads, `${url} read a feature switch`).toBe(0);
    return response;
  } finally {
    state.forbidDb = false;
  }
}

const list = async () => {
  const response = await get("posts.json");
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, any>[];
};
const feed = async () => {
  const response = await get("feed.xml");
  expect(response.status).toBe(200);
  return response.text();
};
const stored = (w: World, key: string) => {
  const bytes = w.fake.read(key);
  return bytes ? Buffer.from(bytes).toString("utf8") : "";
};

/** The public copies' rows that still count. */
const copies = (w: World, postId: string) =>
  w.rows(
    "select * from stored_files where kind = 'blog-public' and belongs_to_id = $1 and deleted_at is null",
    postId,
  );
const nameOf = (address: string) => address.split("/blog-public/media/")[1]!;
const insideKey = (body: string) =>
  `blog-public/media/${body.match(/\/blog-public\/media\/([A-Za-z0-9_.-]+)/)![1]}`;

/** A public post with a cover and one image in its words, published and rebuilt. */
async function withImages(w: World) {
  const exec = await w.publisher("Jordan", "Lee");
  const id: string = randomUUID();
  const cover = await w.image(exec, id);
  const inside = await w.image(exec, id, "image/jpeg");
  await w.published(
    exec,
    {
      readers: "public",
      tags: ["beach"],
      coverFileId: cover.id,
      coverDescription: "Volunteers on the sand",
      body: `<p>We picked up litter.</p><img data-file-id="${inside.id}" alt="Bags of litter" data-caption="Twelve bags">`,
    },
    id,
  );
  await w.runQueued();
  return { exec, cover, inside, id };
}

describe("what the files hold", () => {
  it("Confirm publishing a public post rebuilds the feed and the list with everything the chapter website shows", async () => {
    const w = await world();
    const { id } = await withImages(w);
    const [entry, ...others] = await list();
    expect(others).toEqual([]);
    expect(entry).toMatchObject({
      id,
      title: "Beach cleanup recap",
      coverAlt: "Volunteers on the sand",
      categories: ["Recap"],
      tags: ["beach"],
      author: "Jordan Lee",
      slug: "beach-cleanup-recap",
    });
    expect(Object.keys(entry!)).toEqual(
      expect.arrayContaining([
        "excerpt",
        "body",
        "coverImage",
        "date",
        "editedDate",
        "readTime",
        "link",
        "metaDescription",
        "socialImage",
      ]),
    );
    expect(String(entry!.readTime)).toContain("1");
    expect(entry!.link).toContain("beach-cleanup-recap");
    expect(entry!.excerpt).toContain("We picked up litter.");
    expect(entry!.metaDescription).toContain("We picked up litter.");
    expect(entry!.body).toContain('alt="Bags of litter"');
    expect(entry!.body).toContain("Twelve bags");
    expect(entry!.body).not.toContain("data-file-id");

    const xml = await feed();
    expect(xml).toContain("<rss");
    expect(xml.match(/<item>/g)).toHaveLength(1);
    expect(xml).toContain("Beach cleanup recap");
  });

  it("Confirm the excerpt is the first 30 words when the writer leaves it empty", async () => {
    const w = await world();
    const exec = await w.publisher();
    const words = Array.from({ length: 50 }, (_, i) => `word${i + 1}`);
    await w.published(exec, {
      readers: "public",
      body: `<p>${words.join(" ")}</p>`,
    });
    await w.runQueued();
    const [entry] = await list();
    expect(entry!.excerpt).toContain("word30");
    expect(entry!.excerpt).not.toContain("word31");
  });

  it("Confirm the body in the list is sanitised", async () => {
    const w = await world();
    const exec = await w.publisher();
    await w.published(exec, {
      readers: "public",
      body: '<p onclick="steal()">Hello</p><script>steal()</script>',
    });
    await w.runQueued();
    const [entry] = await list();
    expect(entry!.body).toContain("Hello");
    expect(entry!.body).not.toMatch(/script|onclick|steal/);
  });

  it("Confirm members-only posts, drafts, submitted and scheduled posts, comments and emails are in neither file", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordan", "Lee");
    await w.published(exec, { title: "MEMBERSONLY-post" });
    await w.draft(jordan, { title: "DRAFT-post", readers: "public" });
    const waiting = await w.draft(jordan, {
      title: "SUBMITTED-post",
      readers: "public",
    });
    await w.ok(w.submit(jordan, waiting));
    const later = await w.draft(exec, {
      title: "SCHEDULED-post",
      readers: "public",
    });
    await w.ok(w.publish(exec, later, {}, "2027-03-12T09:00"));
    const id = await w.published(exec, {
      title: "Public one",
      readers: "public",
    });
    await w.comment(jordan, id, "COMMENT-words");
    await w.runQueued();

    const both = stored(w, FEED_KEY) + stored(w, LIST_KEY);
    expect(both).toContain("Public one");
    for (const secret of [
      "MEMBERSONLY",
      "DRAFT-post",
      "SUBMITTED",
      "SCHEDULED",
      "COMMENT-words",
      "@example.test",
    ]) {
      expect(both, secret).not.toContain(secret);
    }
    expect((await list()).map((p) => p.title)).toEqual(["Public one"]);
  });

  it("Confirm likes, comments and views never rebuild the files", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    const writes = () =>
      w.fake.log.filter(
        (l) => l.method === "PUT" && [FEED_KEY, LIST_KEY].includes(l.key!),
      ).length;
    const before = writes();
    expect(before).toBeGreaterThanOrEqual(2);
    await w.ok(
      w.actions.likeBlogPost(w.db, w.as(exec), { postId: id, liked: true }),
    );
    const commentId = await w.comment(exec, id, "Nice");
    await w.ok(
      w.actions.likeBlogComment(w.db, w.as(exec), { commentId, liked: true }),
    );
    await w.ok(w.actions.viewBlogPost(w.db, w.as(exec), { postId: id }));
    await w.ok(w.actions.deleteBlogComment(w.db, w.as(exec), { commentId }));
    await w.runQueued();
    expect(writes()).toBe(before);
  });

  it("Confirm changing a published post, renaming its category and unpublishing it each rebuild both files", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    await w.ok(w.publish(exec, id, { title: "Cleanup, part two" }));
    await w.runQueued();
    let [entry] = await list();
    expect(entry!.title).toBe("Cleanup, part two");
    expect(entry!.editedDate).toBeTruthy();
    expect(await feed()).toContain("Cleanup, part two");

    const recap = (await w.categories()).find((c) => c.name === "Recap")!;
    await w.ok(
      w.actions.renameBlogCategory(w.db, w.as(exec), {
        categoryId: recap.id,
        name: "Stories",
      }),
    );
    await w.runQueued();
    [entry] = await list();
    expect(entry!.categories).toEqual(["Stories"]);
    expect(await feed()).toContain("Stories");

    await w.ok(w.actions.unpublishBlogPost(w.db, w.as(exec), { postId: id }));
    await w.runQueued();
    expect(await list()).toEqual([]);
    expect(await feed()).toContain("<rss");
    expect(await feed()).not.toContain("<item>");
  });

  it("Confirm deleting a public post takes it out of both files", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    await w.ok(w.actions.deleteBlogPost(w.db, w.as(exec), { postId: id }));
    await w.runQueued();
    expect(await list()).toEqual([]);
    expect(await feed()).not.toContain("<item>");
  });

  it("Confirm a scheduled public post reaches the files only when it publishes", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id = await w.draft(exec, { title: "Later", readers: "public" });
    await w.ok(w.publish(exec, id, {}, "2027-02-12T09:00"));
    await w.runQueued();
    expect(stored(w, LIST_KEY)).not.toContain("Later");
    await w.runJobsAt("2027-02-12T17:00:00Z");
    expect((await list()).map((p) => p.title)).toEqual(["Later"]);
  });

  it("Confirm deleting an author's account leaves their public posts as Former member and names them nowhere", async () => {
    const w = await world();
    const exec = await w.publisher();
    const jordan = await w.member("Jordanette", "Leeworthy");
    const id = await w.draft(jordan, { readers: "public" });
    await w.ok(w.submit(jordan, id));
    await w.approve(exec, id);
    await w.runQueued();
    expect((await list())[0]!.author).toBe("Jordanette Leeworthy");

    await w.deleteAccount(jordan);
    await w.runQueued();
    expect((await list())[0]!.author).toBe("Former member");
    const both = (await feed()) + JSON.stringify(await list());
    expect(both).toContain("Former member");
    expect(both).not.toMatch(/Jordanette|Leeworthy/);
  });
});

describe("the public copies of images", () => {
  it("Confirm publishing a public post copies its cover and images in that action, to random names the files point at", async () => {
    const w = await world();
    const exec = await w.publisher();
    const early: string = randomUUID();
    const earlyCover = await w.image(exec, early);
    await w.published(
      exec,
      {
        readers: "public",
        coverFileId: earlyCover.id,
        coverDescription: "Sand",
      },
      early,
    );
    // Before any queued work runs.
    const [copy, ...more] = await copies(w, early);
    expect(more).toEqual([]);
    expect(Buffer.from(w.fake.read(copy!.key)!)).toEqual(
      Buffer.from(earlyCover.bytes),
    );
    await w.ok(w.actions.deleteBlogPost(w.db, w.as(exec), { postId: early }));

    const { cover, inside, id } = await withImages(w);
    const [entry] = await list();
    expect(entry!.coverImage).toMatch(/^https?:\/\/.+\/blog-public\/media\//);
    expect(entry!.socialImage).toMatch(/\/blog-public\/media\//);
    const coverName = nameOf(entry!.coverImage);
    expect(coverName).toMatch(NAME);
    expect(coverName).toMatch(/\.webp$/);
    const inner = insideKey(entry!.body);
    expect(inner).toMatch(/\.jpg$/);
    expect(Buffer.from(w.fake.read(`blog-public/media/${coverName}`)!)).toEqual(
      Buffer.from(cover.bytes),
    );
    expect(Buffer.from(w.fake.read(inner)!)).toEqual(Buffer.from(inside.bytes));
    const keys = (await copies(w, id)).map((r) => r.key);
    expect(keys).toEqual(
      expect.arrayContaining([`blog-public/media/${coverName}`, inner]),
    );
    // The originals stay where they were.
    expect(w.fake.read(cover.key)).toBeTruthy();
    expect(w.fake.read(inside.key)).toBeTruthy();
  });

  it("Confirm a members-only post gets no public copy", async () => {
    const w = await world();
    const exec = await w.publisher();
    const id: string = randomUUID();
    const cover = await w.image(exec, id);
    await w.published(
      exec,
      { coverFileId: cover.id, coverDescription: "Private" },
      id,
    );
    await w.runQueued();
    expect(
      w.fake.keys().filter((k: string) => k.startsWith("blog-public/media/")),
    ).toEqual([]);
  });

  it("Confirm the public rows are written already confirmed, so the daily sweep keeps every one", async () => {
    const w = await world();
    await withImages(w);
    const all = () =>
      w.rows(
        "select * from stored_files where kind = 'blog-public' and deleted_at is null",
      );
    const before = await all();
    expect(before.length).toBeGreaterThanOrEqual(4);
    for (const row of before) expect(row.confirmed_at, row.key).not.toBeNull();
    await w.sweepAt("2027-02-13T20:00:00Z");
    expect(await all()).toHaveLength(before.length);
    for (const row of before)
      expect(w.fake.read(row.key), row.key).toBeTruthy();
  });

  it("Confirm the feed and the list each keep one row of their own, whose size follows each rebuild", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    const own = () =>
      w.rows(
        "select * from stored_files where belongs_to_type = 'blog' order by belongs_to_id",
      );
    const first = await own();
    expect(first.map((r) => [r.belongs_to_id, r.key, r.kind])).toEqual([
      ["feed", FEED_KEY, "blog-public"],
      ["post-list", LIST_KEY, "blog-public"],
    ]);
    for (const row of first)
      expect(row.size).toBe(w.fake.read(row.key)!.length);

    await w.ok(w.actions.unpublishBlogPost(w.db, w.as(exec), { postId: id }));
    await w.runQueued();
    const after = await own();
    expect(after.map((r) => r.id)).toEqual(first.map((r) => r.id));
    for (const row of after) {
      expect(row.deleted_at).toBeNull();
      expect(row.size).toBe(w.fake.read(row.key)!.length);
    }
  });

  it("Confirm two first rebuilds at the same moment both succeed and leave one row each", async () => {
    const w = await world();
    const exec = await w.publisher();
    await w.published(exec, { readers: "public" });
    // The queued rebuild, not yet run: run it twice at once, as two
    // deliveries working through different rows would.
    const [queued] = await w.rows(
      "select payload from outbox where kind = 'blog-rebuild' limit 1",
    );
    expect(queued, "publishing queues a rebuild").toBeDefined();
    const rebuild = () =>
      w.handlers["blog-rebuild"]({
        payload: queued!.payload,
        step: async (_name: string, fn: () => Promise<void>) => fn(),
        db: w.db,
      });
    await Promise.all([rebuild(), rebuild()]);
    expect(
      await w.rows("select 1 from stored_files where belongs_to_type = 'blog'"),
    ).toHaveLength(2);
    expect(await list()).toHaveLength(1);
    expect(await feed()).toContain("<rss");
  });

  it("Confirm unpublishing deletes the post's public copies and their rows in the same action", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    const names = (await copies(w, id)).map((r) => r.key as string);
    expect(names.length).toBeGreaterThanOrEqual(2);
    await w.ok(w.actions.unpublishBlogPost(w.db, w.as(exec), { postId: id }));
    expect(await copies(w, id)).toEqual([]);
    await w.runQueued();
    for (const key of names) expect(w.fake.read(key), key).toBeFalsy();
  });

  it("Confirm deleting a public post deletes its public copies and their rows", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    const names = (await copies(w, id)).map((r) => r.key as string);
    expect(names.length).toBeGreaterThanOrEqual(2);
    await w.ok(w.actions.deleteBlogPost(w.db, w.as(exec), { postId: id }));
    expect(await copies(w, id)).toEqual([]);
    await w.runQueued();
    for (const key of names) expect(w.fake.read(key), key).toBeFalsy();
  });

  it("Confirm making a public post members only deletes its public copies and their rows", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    const names = (await copies(w, id)).map((r) => r.key as string);
    await w.ok(w.publish(exec, id, { readers: "members" }));
    expect(await copies(w, id)).toEqual([]);
    await w.runQueued();
    for (const key of names) expect(w.fake.read(key), key).toBeFalsy();
    expect(await list()).toEqual([]);
  });

  it("Confirm removing an image from a public post deletes that image's copy and keeps the cover's", async () => {
    const w = await world();
    const { exec, id } = await withImages(w);
    const inside = insideKey((await list())[0]!.body);
    await w.ok(w.publish(exec, id, { body: "<p>No picture now.</p>" }));
    expect((await copies(w, id)).map((r) => r.key)).not.toContain(inside);
    await w.runQueued();
    expect(w.fake.read(inside)).toBeFalsy();
    const [after] = await list();
    expect(
      w.fake.read(`blog-public/media/${nameOf(after!.coverImage)}`),
    ).toBeTruthy();
  });
});

describe("the three public routes", () => {
  it("Confirm the feed and the list are served signed out with their own type and cache headers, with no database query or switch read", async () => {
    const w = await world();
    await withImages(w);
    await w.switchBlog("off");
    for (const [route, type] of [
      ["feed.xml", /xml/],
      ["posts.json", /^application\/json/],
    ] as const) {
      const response = await get(route);
      expect(response.status, route).toBe(200);
      const h = response.headers;
      expect(h.get("content-type"), route).toMatch(type);
      expect(h.get("x-content-type-options"), route).toBe("nosniff");
      expect(h.get("access-control-allow-origin"), route).toBe("*");
      expect(h.get("cache-control"), route).toBe(
        "public, s-maxage=300, stale-while-revalidate=86400",
      );
      expect(h.get("location"), route).toBeNull();
      expect(h.get("set-cookie"), route).toBeNull();
    }
  });

  it("Confirm a public image is served signed out with the type from its extension and a day's cache, with no database query or switch read", async () => {
    const w = await world();
    const { cover } = await withImages(w);
    const [entry] = await list();
    await w.switchBlog("off");
    const response = await get("media", nameOf(entry!.coverImage));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=86400, s-maxage=86400",
    );
    expect(Buffer.from(await response.arrayBuffer())).toEqual(
      Buffer.from(cover.bytes),
    );
  });

  it("Confirm a name HQ didn't make is not found before storage is called", async () => {
    const w = await world();
    await withImages(w);
    const good = "abcdefghijklmnopqrstuv";
    const calls = w.fake.log.length;
    for (const name of [
      "..",
      "../feed.xml",
      `../${good}.webp`,
      `${good}/../x.webp`,
      `media/${good}.webp`,
      "..%2F..%2Fblog-image%2Fx",
      `${good}%2F.webp`,
      `${good}%2Ewebp`,
      `%2E%2E%2F${good}.webp`,
      `..\\${good}.webp`,
      "short.webp",
      `${good}.svg`,
      `${good}.html`,
      `${good}.webp.exe`,
      good,
      `${good} .webp`,
      "",
    ]) {
      const response = await get("media", name);
      expect(response.status, JSON.stringify(name)).toBe(404);
    }
    expect(w.fake.log.length).toBe(calls);
  });

  it("Confirm a well-formed name with no file is not found", async () => {
    await world();
    const response = await get("media", "abcdefghijklmnopqrstuv.webp");
    expect(response.status).toBe(404);
  });

  it("Confirm the proxy never runs for the public files, so no visit is redirected to sign in", async () => {
    const { config } = await load("@root/proxy.ts");
    const matches = (p: string) =>
      (config.matcher as string[]).some((m) => new RegExp(`^${m}$`).test(p));
    for (const p of [
      "/blog-public/feed.xml",
      "/blog-public/posts.json",
      "/blog-public/media/abcdefghijklmnopqrstuv.webp",
    ]) {
      expect(matches(p), p).toBe(false);
    }
    for (const p of ["/blog", "/blog/new", "/events", "/"]) {
      expect(matches(p), p).toBe(true);
    }
  });
});
