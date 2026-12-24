import type { Area, Line } from "../line.ts";
import type { World } from "../world.ts";

// The blog: a post before it's published is its author's and the approvers'.

const draft = "30000000-0000-4000-8000-000000000001";
const live = "30000000-0000-4000-8000-000000000002";
const comment = "30000000-0000-4000-8000-000000000003";
const liveVersion = "30000000-0000-4000-8000-000000000006";
const version = "30000000-0000-4000-8000-000000000004";
const fields = {
  title: "A post",
  coverFileId: null,
  coverDescription: "",
  excerpt: "Words",
  body: "<p>Words</p>",
  tags: [],
  readers: "members" as const,
  categoryIds: [],
  slug: null,
  metaDescription: null,
  sharingImageFileId: null,
};
const cover = "30000000-0000-4000-8000-000000000005";
const posts = async (w: World) => {
  await w.db.insert(w.tables.storedFiles).values({
    id: cover,
    key: "blog-image/made-up",
    bucket: "hq-test-private",
    kind: "blog-image",
    size: 1,
    contentType: "image/webp",
    uploadedBy: w.people.plain,
    confirmedAt: w.hours(-1),
    belongsToType: "blog_post",
    belongsToId: draft,
  });
  await w.db.insert(w.tables.blogPosts).values([
    {
      id: draft,
      authorMemberId: w.people.plain,
      title: "A post",
      excerpt: "Words",
      body: "<p>Words</p>",
      coverFileId: cover,
    },
    {
      id: live,
      authorMemberId: w.people.plain,
      title: "A live post",
      excerpt: "Words",
      body: "<p>Words</p>",
      state: "published",
      slug: "a-live-post",
      coverFileId: cover,
      publishedAt: w.hours(-1),
    },
  ]);
  await w.db.insert(w.tables.blogComments).values({
    id: comment,
    postId: live,
    authorMemberId: w.people.goer,
    text: "Hello",
  });
  await w.db.insert(w.tables.blogPostVersions).values(
    [
      { id: version, postId: draft },
      { id: liveVersion, postId: live },
    ].map((v) => ({
      ...v,
      savedByMemberId: w.people.plain,
      fields: fields as never,
    })),
  );
};
const sentIn = (w: World) =>
  w.db
    .update(w.tables.blogPosts)
    .set({ state: "submitted", submittedAt: w.hours(-1) })
    .where(w.is(w.tables.blogPosts.id, draft));
const base = { savedAt: null, saves: [version] };

/** For whoever is signed in, on a post they can read: never someone's draft. */
const reads = (input: (postId: string) => object): Line => ({
  who: "whoever is signed in, on a published post",
  given: posts,
  input: () => input(live),
  allowed: ["plain", "other"],
  refused: [{ as: "other", input: () => input(draft) }],
});
const APPROVES = "only:publish-blog-posts";
const EDITS =
  "the post's author, except while it waits for approval, and Publish blog posts once it's published";
const TAKES_DOWN =
  "the post's author, and Publish blog posts once it's sent in";
/** The author's draft, which nobody else can change. */
const edits = (input: (postId: string) => object | string): Line => ({
  who: EDITS,
  given: posts,
  input: () => input(draft),
  allowed: ["plain", { as: APPROVES, input: () => input(live) }],
  refused: [
    "other",
    APPROVES,
    { as: "plain", given: sentIn },
    { as: "all-but:publish-blog-posts", input: () => input(live) },
  ],
});
/** The live post, and its author's draft. */
const takesDown = (input: (postId: string) => object): Line => ({
  who: TAKES_DOWN,
  given: posts,
  input: () => input(live),
  allowed: ["plain", APPROVES, "admin"],
  refused: [
    "other",
    "all-but:publish-blog-posts",
    { as: APPROVES, input: () => input(draft) },
  ],
});

export default {
  "blog.likeBlogPost": reads((postId) => ({ postId, liked: true })),
  "blog.viewBlogPost": reads((postId) => ({ postId })),
  "blog.addBlogComment": reads((postId) => ({
    id: "30000000-0000-4000-8000-000000000009",
    postId,
    text: "Hello",
  })),
  "blog.likeBlogComment": {
    who: "whoever is signed in, on a published post",
    given: posts,
    input: () => ({ commentId: comment, liked: true }),
    allowed: ["other"],
    refused: [
      {
        as: "other",
        given: (w) =>
          w.db
            .update(w.tables.blogPosts)
            .set({ state: "draft", publishedAt: null })
            .where(w.is(w.tables.blogPosts.id, live)),
      },
    ],
  },
  "blog.deleteBlogComment": {
    who: "whoever wrote the comment, the post's author, and Publish blog posts",
    given: posts,
    input: () => ({ commentId: comment }),
    allowed: ["goer", "plain", APPROVES, "admin"],
    refused: ["other", "all-but:publish-blog-posts"],
  },
  "blog.deleteBlogPost": takesDown((postId) => ({ postId })),
  "blog.setBlogComments": takesDown((postId) => ({ postId, off: true })),
  "blog.saveBlogDraft": edits((id) => ({ id, fields, base })),
  "blog.submitBlogPost": {
    who: "the post's author",
    given: posts,
    input: () => ({ id: draft, fields, base, publishAt: null }),
    allowed: ["plain"],
    refused: ["other", APPROVES],
    stopsLater: true,
  },
  "blog.restoreBlogVersion": edits((postId) => ({
    postId,
    versionId: postId === live ? liveVersion : version,
    base,
  })),
  "blog.publishBlogPost": {
    who: "on their own post or a published one",
    given: posts,
    input: () => ({ id: live, fields, base, publishAt: null }),
    allowed: [APPROVES, "admin"],
    refused: [
      "plain",
      {
        as: APPROVES,
        input: () => ({ id: draft, fields, base, publishAt: null }),
      },
    ],
    stopsLater: true,
  },
  "blog.unpublishBlogPost": {
    who: "unless its author's account was deleted",
    given: posts,
    input: () => ({ postId: live }),
    allowed: [APPROVES, "admin"],
    refused: [
      "plain",
      {
        as: APPROVES,
        given: (w) =>
          w.db
            .update(w.tables.members)
            .set({ removedAt: w.hours(-1), deletedAt: w.hours(-1) })
            .where(w.is(w.tables.members.id, w.people.plain)),
      },
    ],
  },
  "/blog/actions.savedImages": {
    ...edits((postId) => postId),
    saysYes: (images) => Object.keys(images as object).length > 0,
  },
  "/blog/actions.versions": {
    ...edits((postId) => postId),
    saysYes: (versions) => (versions as unknown[]).length > 0,
  },
  "/blog/actions.linkPreview": {
    who: "everyone",
    given: (w) =>
      w.db.insert(w.tables.linkPreviews).values({
        url: "https://example.test/",
        preview: { title: "A page" } as never,
      }),
    input: () => "https://example.test/",
    allowed: ["plain"],
    saysYes: (answer) => answer !== null,
  },
  "GET /api/blog/posts": { who: "everyone", allowed: ["plain"] },
  "POST /api/blog/draft": edits((id) => ({ body: { id, fields, base } })),
} satisfies Area;
