// The database, members and fake storage the blog's Vitest specs share. Not a
// test file.
//
// The interface the specs build to:
//   server/features/list.ts     a "blog" entry; featureForPath says "blog" for /blog, every page
//                               under it and /settings/chapter/blog, and null under /blog-public/
//   lib/blog.ts                 BlogFields, the fields the editor saves
//   server/actions/blog.ts      each called (db, actor, input), feature "blog":
//     saveBlogDraft({ id, fields, base, saveId? }) -> data { id, newer, versionId, savedAt }; the
//                              caller makes the id and the first call creates the post.
//                              `base` is { savedAt, saves }: the post's last save the editor knows
//                              (null for a post never saved) and the ids of its own saves it never
//                              heard back from. publish, submit and restore take it too. When the
//                              post was saved since, nothing changes, the words are kept as a
//                              version and the answer is data.newer (publish: data.state "newer"). On a published or scheduled post it
//                              saves the pending edit only. Refused ("forbidden") while the post or
//                              its changes wait for approval
//     publishBlogPost({ id, fields, base, saveId?, publishAt? })   publisher; also publishes a post's changes;
//                                                   copies a public post's images itself
//     submitBlogPost({ id, fields, base, saveId?, publishAt? })
//     approveBlogPost({ postId }), sendBackBlogPost({ postId, note })
//     unpublishBlogPost({ postId }), deleteBlogPost({ postId })
//     featureBlogPost({ postId, featured }), setBlogComments({ postId, off })
//     restoreBlogVersion({ postId, versionId, base })
//     likeBlogPost({ postId, liked }), likeBlogComment({ commentId, liked })
//     addBlogComment({ id, postId, parentId, text }), deleteBlogComment({ commentId })
//     viewBlogPost({ postId })
//     addBlogCategory({ name }), renameBlogCategory({ categoryId, name }),
//     moveBlogCategory({ categoryId, direction }), deleteBlogCategory({ categoryId })
//   publishAt is "YYYY-MM-DDTHH:mm" in the chapter's time zone, or null.
//   server/blog/read.ts         listBlogPosts(db, access, { q?, categoryId?, tag?, month?,
//                               authorId?, readers?, from?, to?, sort?, after? }) ->
//                               { posts: [{ id }], next, total }
//   server/jobs handlers        "blog-publish" (scheduled_job key blog-publish:<post id>) and
//                               "blog-rebuild" (outbox), which writes the feed and the post list
//   stored file kinds           "blog-image" (uploads) and "blog-public"
//   server/search.ts            a search type "blog-posts", off to start; a row's label is the title
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect } from "vitest";
import { createFakeR2 } from "./support/fake-r2.ts";
import { acceptInvitation } from "./accept-invitation.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type State = {
  db: unknown;
  forbidDb: boolean;
  dbReads: number;
  switchReads: number;
  published: { delaySeconds: number }[];
};

export async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

/** The app's own database is the test's, and reading it can be forbidden. */
export function mockDb(state: State, original: any) {
  return {
    ...original,
    getDb: () => {
      state.dbReads += 1;
      if (state.forbidDb) throw new Error("The database was read.");
      return state.db;
    },
  };
}

/** What would go to QStash is recorded instead of sent. */
export function mockQStash(state: State, original: any) {
  return {
    ...original,
    getQStash: () => ({
      async publish(m: { delaySeconds?: number }) {
        state.published.push({ delaySeconds: m.delaySeconds ?? 0 });
      },
      async verify() {
        return true;
      },
    }),
  };
}

const open: { close: () => Promise<void> }[] = [];
const ENV = ["APP_SWITCHES", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET"] as const;

export function hooks(state: State) {
  let saved: (string | undefined)[] = [];
  beforeEach(() => {
    saved = ENV.map((name) => process.env[name]);
    delete process.env.APP_SWITCHES;
    process.env.BETTER_AUTH_URL = "https://hq.example.test";
    process.env.BETTER_AUTH_SECRET = "test-secret-0123456789-abcdefghijklmnop";
    Object.assign(state, {
      db: null,
      forbidDb: false,
      dbReads: 0,
      switchReads: 0,
    });
    state.published.length = 0;
  });
  afterEach(async () => {
    ENV.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
    try {
      (await load("@root/server/clock.ts")).unpinClock();
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      (await load("@root/server/storage/client.ts")).resetStorage();
    } catch {
      /* the test itself reports the missing module */
    }
    while (open.length) await open.pop()!.close();
  });
}

/** All the words of a notification's parts, joined. */
export function textOf(parts: unknown): string {
  if (typeof parts === "string") return parts;
  if (Array.isArray(parts)) return parts.map(textOf).join("");
  if (parts && typeof parts === "object") {
    return Object.values(parts)
      .filter((v) => typeof v === "string" || typeof v === "object")
      .map(textOf)
      .join("");
  }
  return "";
}

// Noon in the chapter's time zone (America/Los_Angeles, UTC-8 in February).
const NOW = new Date("2027-02-10T20:00:00Z");

type Person = { id: string };
export type Base = { savedAt: string | null; saves: string[] };
/** What a save is based on, and its own id. The post as it is now, unless given. */
type From = { base?: Base; saveId?: string };
type Fields = Record<string, unknown>;

export function useBlogWorld(state: State) {
  return async function world() {
    const clock = await load("@root/server/clock.ts");
    clock.pinClock(NOW);
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const s = await load("@root/server/db/schema.ts");
    const t: { db: any; close: () => Promise<void> } = await createTestDb();
    open.push(t);
    const db = t.db;
    state.db = db;

    const fake = createFakeR2({ now: () => clock.now() });
    const storage = await load("@root/server/storage/client.ts");
    storage.setStorage(fake.storage);

    const insert = async (table: unknown, values: any) =>
      (await db.insert(table).values(values).returning())[0] as { id: string };
    const rows = async (query: string, ...params: unknown[]) =>
      (await db.$client.query(query, params)).rows as Record<string, any>[];

    const term = await insert(s.terms, {
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    });
    // HQ defaults to UTC; a chapter of its own shows wall-clock times are
    // converted rather than read as UTC.
    await insert(s.chapterSettings, {
      name: "timeZone",
      value: "America/Los_Angeles",
    });
    for (const name of ["blog", "remove-members"]) {
      await insert(s.featureSwitches, { name, state: "everyone" });
    }
    const features = await load("@root/server/features/check.ts");
    features.clearSwitchCache();

    let n = 0;
    const member = (firstName = "Test", lastName = "Person") =>
      insert(s.members, {
        firstName,
        lastName,
        email: `${firstName.toLowerCase()}.${++n}@example.test`,
      }).then((m: any) => acceptInvitation(db, m));
    const grantedOnly = async (m: Person, permission: string) => {
      const role = await insert(s.roles, { name: `Role ${randomUUID()}` });
      await insert(s.rolePermissions, { roleId: role.id, permission });
      await insert(s.grants, {
        roleId: role.id,
        termId: term.id,
        memberId: m.id,
      });
      return m;
    };
    const publisher = async (firstName = "Pat", lastName = "Publisher") =>
      grantedOnly(await member(firstName, lastName), "publish-blog-posts");
    const admin = async () => {
      const m = await member("Ada", "Admin");
      await insert(s.admins, { memberId: m.id });
      return m;
    };

    const actions = await load("@root/server/actions/blog.ts");
    const as = (m: Person) => ({ memberId: m.id });
    const ok = async (result: Promise<any>) => {
      const r = await result;
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      return r.data;
    };

    /** The categories in the chapter's order. */
    const categories = async () =>
      (await rows(
        "select id, name from blog_categories order by sort_order",
      )) as { id: string; name: string }[];
    const fields = async (over: Fields = {}): Promise<Fields> => {
      const all = await categories();
      return {
        title: "Beach cleanup recap",
        coverFileId: null,
        coverDescription: "",
        categoryIds: [(all.find((c) => c.name === "Recap") ?? all[0])?.id],
        tags: [],
        body: "<p>We picked up litter at Mission Bay.</p>",
        excerpt: "",
        readers: "members",
        slug: null,
        metaDescription: null,
        sharingImageFileId: null,
        ...over,
      };
    };

    /** Each post's fields as last sent, for the actions that send them again. */
    const sent = new Map<string, Fields>();
    const next = async (id: string, over: Fields) => {
      const value = { ...(sent.get(id) ?? (await fields())), ...over };
      sent.set(id, value);
      return value;
    };
    /** The base an editor that just read the post would send. */
    const baseOf = async (id: string): Promise<Base> => {
      const [post] = await rows(
        "select saved_at from blog_posts where id = $1",
        id,
      );
      return {
        savedAt: post ? new Date(post.saved_at).toISOString() : null,
        saves: [],
      };
    };
    const written = async (id: string, over: Fields, from: From) => ({
      id,
      fields: await next(id, over),
      base: from.base ?? (await baseOf(id)),
      ...(from.saveId ? { saveId: from.saveId } : {}),
    });
    const save = async (
      who: Person,
      id: string,
      over: Fields = {},
      from: From = {},
    ) => actions.saveBlogDraft(db, as(who), await written(id, over, from));
    const submit = async (
      who: Person,
      id: string,
      over: Fields = {},
      publishAt: string | null = null,
      from: From = {},
    ) =>
      actions.submitBlogPost(db, as(who), {
        ...(await written(id, over, from)),
        publishAt,
      });
    const publish = async (
      who: Person,
      id: string,
      over: Fields = {},
      publishAt: string | null = null,
      from: From = {},
    ) =>
      actions.publishBlogPost(db, as(who), {
        ...(await written(id, over, from)),
        publishAt,
      });
    const approve = (who: Person, postId: string) =>
      ok(actions.approveBlogPost(db, as(who), { postId }));
    const draft = async (who: Person, over: Fields = {}, id?: string) => {
      const postId = id ?? randomUUID();
      await ok(save(who, postId, over));
      return postId;
    };
    const published = async (who: Person, over: Fields = {}, id?: string) => {
      const postId = await draft(who, over, id);
      await ok(publish(who, postId));
      return postId;
    };
    const comment = async (
      who: Person,
      postId: string,
      text: string,
      parentId: string | null = null,
    ) => {
      const id: string = randomUUID();
      await ok(
        actions.addBlogComment(db, as(who), { id, postId, parentId, text }),
      );
      return id;
    };

    /** A finished upload of an image, the way the editor leaves one. */
    const image = async (
      who: Person,
      postId: string,
      contentType = "image/webp",
    ) => {
      const bytes = new TextEncoder().encode(`image ${randomUUID()}`);
      const key = `blog-image/${randomUUID()}`;
      const { bucket } = await storage.putObject(key, bytes, contentType);
      const file = await insert(s.storedFiles, {
        key,
        bucket,
        kind: "blog-image",
        size: bytes.length,
        contentType,
        uploadedBy: who.id,
        confirmedAt: clock.now(),
        belongsToType: "blog-post",
        belongsToId: postId,
      });
      return { id: file.id, key, bytes };
    };

    const post = async (id: string) =>
      (await rows("select * from blog_posts where id = $1", id))[0]!;
    const notices = (m: Person) =>
      rows(
        "select * from notifications where member_id = $1 order by created_at desc",
        m.id,
      );
    const jobs = () => rows("select * from scheduled_job order by created_at");

    const outbox = await load("@root/server/jobs/outbox.ts");
    const { handlers, dailyTasks } = await load(
      "@root/server/jobs/handlers.ts",
    );
    const pin = (at: string) => clock.pinClock(new Date(at));
    /** Carries out the queued work, the way the delivery route does. */
    const runQueued = () => outbox.processOutbox(db, handlers);
    const runJobsAt = async (at: string) => {
      pin(at);
      for (const job of await jobs()) {
        await outbox.processOutbox(db, handlers, { forJob: job.key });
      }
      await runQueued();
    };
    const sweepAt = async (at: string) => {
      pin(at);
      for (const task of dailyTasks) {
        // Another feature's daily work failing here isn't this test's business.
        await task({ db, qstash: null }).catch(() => {});
      }
      await runQueued();
    };

    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const search = async (who: Person, q: string) => {
      const searching = await load("@root/server/search.ts");
      const groups = await searching.search(db, await loadAccess(db, who.id), {
        q,
        types: ["blog-posts"],
      });
      return {
        total: (groups[0]?.total ?? 0) as number,
        labels: (groups[0]?.rows ?? []).map(
          (r: { label: string }) => r.label,
        ) as string[],
      };
    };
    const feed = async (who: Person, query: Fields = {}) => {
      const { listBlogPosts } = await load("@root/server/blog/read.ts");
      const found = await listBlogPosts(
        db,
        await loadAccess(db, who.id),
        query,
      );
      return {
        ids: found.posts.map((p: { id: string }) => p.id) as string[],
        next: found.next,
        total: found.total as number,
      };
    };

    const switchBlog = async (value: "off" | "everyone") => {
      await db.$client.query(
        "update feature_switch set state = $1 where name = 'blog'",
        [value],
      );
      features.clearSwitchCache();
    };

    const deleteAccount = async (m: Person) => {
      const officer = await grantedOnly(
        await member("Dee", "Deleter"),
        "delete-an-account",
      );
      const { deleteAccount: remove } = await load(
        "@root/server/actions/members.ts",
      );
      await ok(remove(db, as(officer), { memberId: m.id }));
    };

    return {
      db,
      s,
      now: NOW,
      fake,
      handlers,
      insert,
      rows,
      member,
      publisher,
      admin,
      actions,
      as,
      ok,
      categories,
      fields,
      baseOf,
      save,
      submit,
      publish,
      approve,
      draft,
      published,
      comment,
      image,
      post,
      notices,
      jobs,
      pin,
      runQueued,
      runJobsAt,
      sweepAt,
      search,
      feed,
      switchBlog,
      deleteAccount,
    };
  };
}
