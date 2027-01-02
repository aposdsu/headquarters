import {
  and,
  arrayContains,
  arrayOverlaps,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  excerptOf,
  POSTS_PER_BATCH,
  readMinutes,
  type BlogFields,
  type Readers,
  type Sort,
} from "../../lib/blog.ts";
import {
  richTextFileIds,
  richTextPreviewLinks,
  withFigures,
} from "../../lib/rich-text.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterDayStart, formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  blogCategories,
  blogCommentLikes,
  blogComments,
  blogLikes,
  blogPostCategories,
  blogPosts,
  blogPostVersions,
  blogPostViews,
  memberAccountTypes,
  members,
  outbox,
  storedFiles,
  terms,
} from "../db/schema.ts";
import {
  FORMER_MEMBER,
  memberInitials,
  memberName,
  memberNameColumns,
  memberNameSql,
  shownFirstName,
} from "../members/name.ts";
import { loadPhotoUrls } from "../members/photos.ts";
import type { Access } from "../permissions/check.ts";
import { readProfileFields } from "../profile-fields.ts";
import { signDownload } from "../storage/client.ts";
import { termOnDay } from "../terms.ts";
import {
  canDeletePost,
  canEditPost,
  canReadPost,
  isPublisher,
} from "./access.ts";
import { editableFields, type BlogPost } from "./fields.ts";
import { POST_LIST_KEY } from "./public-files.ts";
import { REBUILD_KIND } from "./rebuild.ts";
import { allIn } from "../in-turn.ts";

// What the blog's pages show. Dates are ISO strings, so a card can go to the
// browser as it is.

/** Who wrote something. A former member has no id, so nothing links to them. */
export type Author = {
  id: string | null;
  name: string;
  /** The name they go by, for a line like "Note to Mary". */
  firstName: string;
  initials: string | null;
  photoUrl: string | null;
};

export type Category = { id: string; name: string };

export type PostCard = {
  id: string;
  title: string;
  excerpt: string;
  categories: Category[];
  readers: Readers;
  publishedAt: string;
  readMinutes: number;
  author: Author;
  coverUrl: string | null;
  featured: boolean;
};

type PostQuery = {
  q?: string;
  categoryId?: string;
  tag?: string;
  /** "2027-03", in the chapter's time zone. */
  month?: string;
  authorId?: string;
  readers?: Readers;
  /** "YYYY-MM-DD", both included. */
  from?: string;
  to?: string;
  sort?: Sort;
  /** Where the last batch ended, as `next` gave it. */
  after?: string | null;
};

const containing = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** A post's title, words, or author's name; a former member's name finds nothing. */
const matching = (text: string): SQL =>
  or(
    ilike(blogPosts.title, containing(text)),
    sql`regexp_replace(${blogPosts.body}, '<[^>]*>', ' ', 'g') ilike ${containing(text)}`,
    and(isNull(members.deletedAt), ilike(memberNameSql, containing(text))),
  )!;

const views = sql<number>`(select count(*)::int from ${blogPostViews} where ${blogPostViews.postId} = ${blogPosts.id})`;

const authorColumns = { ...memberNameColumns, deletedAt: members.deletedAt };
type AuthorRow = Parameters<typeof memberName>[0] & {
  id: string;
  deletedAt: Date | null;
};

async function authorsOf(
  db: Database,
  rows: AuthorRow[],
): Promise<(row: AuthorRow) => Author> {
  const photos = await loadPhotoUrls(
    db,
    [...new Set(rows.filter((r) => !r.deletedAt).map((r) => r.id))],
    "small",
  );
  return (row) =>
    row.deletedAt
      ? {
          id: null,
          name: FORMER_MEMBER,
          firstName: FORMER_MEMBER,
          initials: null,
          photoUrl: null,
        }
      : {
          id: row.id,
          name: memberName(row),
          firstName: shownFirstName(row),
          initials: memberInitials(row),
          photoUrl: photos.get(row.id) ?? null,
        };
}

/** Links that open these stored images for an hour. */
async function imageLinks(
  db: Database,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  if (!wanted.length) return new Map();
  const files = await db
    .select({
      id: storedFiles.id,
      bucket: storedFiles.bucket,
      key: storedFiles.key,
    })
    .from(storedFiles)
    .where(
      and(
        inArray(storedFiles.id, wanted),
        eq(storedFiles.kind, "blog-image"),
        isNull(storedFiles.deletedAt),
      ),
    );
  return new Map(
    await Promise.all(
      files.map(
        async (f) => [f.id, await signDownload(f.bucket, f.key)] as const,
      ),
    ),
  );
}

async function categoriesOf(
  db: Database,
  postIds: string[],
): Promise<Map<string, Category[]>> {
  const found = new Map<string, Category[]>();
  if (!postIds.length) return found;
  const rows = await db
    .select({
      postId: blogPostCategories.postId,
      id: blogCategories.id,
      name: blogCategories.name,
    })
    .from(blogPostCategories)
    .innerJoin(
      blogCategories,
      eq(blogCategories.id, blogPostCategories.categoryId),
    )
    .where(inArray(blogPostCategories.postId, postIds))
    .orderBy(asc(blogCategories.sortOrder), asc(blogCategories.name));
  for (const { postId, ...category } of rows) {
    found.set(postId, [...(found.get(postId) ?? []), category]);
  }
  return found;
}

async function toCards(
  db: Database,
  rows: { post: BlogPost; author: AuthorRow }[],
): Promise<PostCard[]> {
  const [author, links, categories] = await allIn(db, [
    async () =>
      authorsOf(
        db,
        rows.map((r) => r.author),
      ),
    async () =>
      imageLinks(
        db,
        rows.map((r) => r.post.coverFileId),
      ),
    async () =>
      categoriesOf(
        db,
        rows.map((r) => r.post.id),
      ),
  ]);
  return rows.map(({ post, author: by }) => ({
    id: post.id,
    title: post.title,
    excerpt: excerptOf(post),
    categories: categories.get(post.id) ?? [],
    readers: post.readers,
    publishedAt: post.publishedAt!.toISOString(),
    readMinutes: readMinutes(post.body),
    author: author(by),
    coverUrl: (post.coverFileId && links.get(post.coverFileId)) || null,
    featured: post.featuredAt !== null,
  }));
}

const posts = (db: Database) =>
  db
    .select({ post: blogPosts, author: authorColumns })
    .from(blogPosts)
    .innerJoin(members, eq(members.id, blogPosts.authorMemberId));

/** Midnight at the start of a month, `plus` months later. */
function monthStart(month: string, timeZone: string, plus = 0): Date {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + plus;
  const start = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
  return chapterDayStart(start, timeZone);
}

/** Whether the feed is as it opens: nothing searched or filtered, newest first. */
const plain = (query: PostQuery) =>
  Object.entries(query).every(
    ([key, value]) =>
      !value || key === "after" || (key === "sort" && value === "newest"),
  );

/**
 * Published posts, a batch at a time. The featured post comes first while
 * nothing is searched or filtered and the newest come first.
 *
 * ponytail: `next` is how many came before, so a post published between two
 * batches shows one card twice (the page drops repeats); a keyset cursor for
 * each sort would fix it if the blog gets that busy.
 */
export async function listBlogPosts(
  db: Database,
  _access: Access,
  query: PostQuery,
): Promise<{ posts: PostCard[]; next: string | null; total: number }> {
  const { timeZone } = await getChapterSettings(db);
  const text = query.q?.trim();
  const where = and(
    eq(blogPosts.state, "published"),
    text ? matching(text) : undefined,
    query.categoryId
      ? inArray(
          blogPosts.id,
          db
            .select({ id: blogPostCategories.postId })
            .from(blogPostCategories)
            .where(eq(blogPostCategories.categoryId, query.categoryId)),
        )
      : undefined,
    query.tag ? arrayContains(blogPosts.tags, [query.tag]) : undefined,
    query.authorId
      ? and(
          eq(blogPosts.authorMemberId, query.authorId),
          isNull(members.deletedAt),
        )
      : undefined,
    query.readers ? eq(blogPosts.readers, query.readers) : undefined,
    query.month
      ? and(
          gte(blogPosts.publishedAt, monthStart(query.month, timeZone)),
          lt(blogPosts.publishedAt, monthStart(query.month, timeZone, 1)),
        )
      : undefined,
    query.from
      ? gte(blogPosts.publishedAt, chapterDayStart(query.from, timeZone))
      : undefined,
    query.to
      ? lt(blogPosts.publishedAt, chapterDayStart(query.to, timeZone, 1))
      : undefined,
  );
  const sort = query.sort ?? "newest";
  const newest = [desc(blogPosts.publishedAt), desc(blogPosts.id)];
  const order = plain(query)
    ? [sql`${blogPosts.featuredAt} is null`, ...newest]
    : sort === "oldest"
      ? [asc(blogPosts.publishedAt), asc(blogPosts.id)]
      : sort === "most-read"
        ? [desc(views), ...newest]
        : newest;
  const start = Math.max(0, Number.parseInt(query.after ?? "", 10) || 0);
  const [rows, [count]] = await allIn(db, [
    async () =>
      posts(db)
        .where(where)
        .orderBy(...order)
        .limit(POSTS_PER_BATCH)
        .offset(start),
    async () =>
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(blogPosts)
        .innerJoin(members, eq(members.id, blogPosts.authorMemberId))
        .where(where),
  ]);
  const end = start + rows.length;
  const total = count!.total;
  return {
    posts: await toCards(db, rows),
    next: rows.length > 0 && end < total ? String(end) : null,
    total,
  };
}

/** What Search finds: posts the member may read, their own and waiting ones included. */
export async function findBlogPosts(
  db: Database,
  access: Access,
  text: string,
) {
  const rows = await posts(db).where(
    and(
      matching(text),
      or(
        eq(blogPosts.state, "published"),
        eq(blogPosts.authorMemberId, access.memberId),
        isPublisher(access) ? waitingPosts : undefined,
      ),
    ),
  );
  return rows.map(({ post, author }) => ({
    id: post.id,
    title: post.title,
    author: author.deletedAt ? FORMER_MEMBER : memberName(author),
    date: post.publishedAt ?? post.savedAt,
    published: post.state === "published",
  }));
}

export type PostRow = {
  id: string;
  title: string;
  /** Opens the post page while it waits, and the editor otherwise. */
  status: "draft" | "submitted" | "scheduled" | "sent-back" | "published";
  /** These are changes to a post that's already published. */
  changes: boolean;
  /** When what `status` says happened, or will (scheduled). */
  at: string;
  /** Who sent it back. */
  by: string | null;
  views: number | null;
};

/** The member's own unfinished posts, the last one edited first, then their published ones. */
export async function listOwnPosts(
  db: Database,
  memberId: string,
): Promise<PostRow[]> {
  const rows = await db
    .select({ post: blogPosts, views, by: authorColumns })
    .from(blogPosts)
    .leftJoin(members, eq(members.id, blogPosts.sentBackByMemberId))
    .where(eq(blogPosts.authorMemberId, memberId))
    .orderBy(
      sql`${blogPosts.state} = 'published' and ${blogPosts.pendingEdit} is null`,
      desc(blogPosts.savedAt),
    );
  return rows.map(({ post, views, by }) => {
    const changes = post.state === "published" && post.pendingEdit !== null;
    const [status, at] =
      (post.state === "submitted" && ["submitted", post.submittedAt!]) ||
      (post.pendingSubmittedAt && ["submitted", post.pendingSubmittedAt]) ||
      (post.sentBackAt && ["sent-back", post.sentBackAt]) ||
      (post.state === "scheduled" && ["scheduled", post.publishAt!]) ||
      (post.state === "published" &&
        !changes && ["published", post.publishedAt!]) ||
      (["draft", post.savedAt] as const);
    return {
      id: post.id,
      title: post.pendingEdit?.title ?? post.title,
      status: status as PostRow["status"],
      changes,
      at: (at as Date).toISOString(),
      by: by?.id ? (by.deletedAt ? FORMER_MEMBER : memberName(by)) : null,
      views: post.state === "published" ? views : null,
    };
  });
}

const waitingPosts = or(
  eq(blogPosts.state, "submitted"),
  isNotNull(blogPosts.pendingSubmittedAt),
)!;

export type WaitingRow = {
  id: string;
  title: string;
  author: Author;
  at: string;
  changes: boolean;
};

/** What waits for a publisher, the longest wait first. */
export async function listWaiting(db: Database): Promise<WaitingRow[]> {
  const rows = await posts(db)
    .where(waitingPosts)
    .orderBy(
      sql`coalesce(${blogPosts.pendingSubmittedAt}, ${blogPosts.submittedAt})`,
    );
  const author = await authorsOf(
    db,
    rows.map((r) => r.author),
  );
  return rows.map((r) => ({
    id: r.post.id,
    title: r.post.pendingEdit?.title ?? r.post.title,
    author: author(r.author),
    at: (r.post.pendingSubmittedAt ?? r.post.submittedAt!).toISOString(),
    changes: r.post.state === "published",
  }));
}

/** The counters on the Your drafts and Waiting for approval tabs. */
export async function countTabs(db: Database, access: Access) {
  const [drafts, waiting] = await allIn(db, [
    async () =>
      db.$count(
        blogPosts,
        and(
          eq(blogPosts.authorMemberId, access.memberId),
          or(
            ne(blogPosts.state, "published"),
            isNotNull(blogPosts.pendingEdit),
          ),
        ),
      ),
    async () =>
      isPublisher(access) ? db.$count(blogPosts, waitingPosts) : null,
  ]);
  return { drafts, waiting };
}

/** Each month with published posts and how many, the latest first. */
export async function listMonths(
  db: Database,
): Promise<{ month: string; count: number }[]> {
  const { timeZone } = await getChapterSettings(db);
  const month = sql<string>`to_char(${blogPosts.publishedAt} at time zone ${timeZone}, 'YYYY-MM')`;
  const rows = await db
    .select({ month: month.as("month"), count: sql<number>`count(*)::int` })
    .from(blogPosts)
    .where(eq(blogPosts.state, "published"))
    .groupBy(sql`1`)
    .orderBy(sql`1 desc`);
  return rows;
}

/** Everyone with a published post, by name. A former member isn't listed. */
export async function listAuthors(
  db: Database,
): Promise<{ id: string; name: string }[]> {
  const rows = await db
    .selectDistinct(memberNameColumns)
    .from(blogPosts)
    .innerJoin(members, eq(members.id, blogPosts.authorMemberId))
    .where(and(eq(blogPosts.state, "published"), isNull(members.deletedAt)));
  return rows
    .map((r) => ({ id: r.id, name: memberName(r) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The chapter's categories in its order. */
export const listCategories = (db: Database): Promise<Category[]> =>
  db
    .select({ id: blogCategories.id, name: blogCategories.name })
    .from(blogCategories)
    .orderBy(asc(blogCategories.sortOrder), asc(blogCategories.name));

/** The tags on published posts, for the editor's suggestions, the most used first. */
export async function listTags(db: Database): Promise<string[]> {
  const rows = await db
    .select({ tag: sql<string>`unnest(${blogPosts.tags})`.as("tag") })
    .from(blogPosts)
    .where(eq(blogPosts.state, "published"))
    .groupBy(sql`1`)
    .orderBy(sql`count(*) desc`, sql`1`)
    .limit(200);
  return rows.map((r) => r.tag);
}

/**
 * The term someone joined in: the one that names it, or for an imported
 * member, added to HQ after their first term ended, that first term.
 */
async function joinedTerm(db: Database, id: string, createdAt: Date) {
  const { timeZone } = await getChapterSettings(db);
  const [first] = await db
    .select({ name: terms.name, endsOn: terms.endsOn })
    .from(memberAccountTypes)
    .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
    .where(eq(memberAccountTypes.memberId, id))
    .orderBy(asc(terms.startsOn))
    .limit(1);
  const joinedOn = formatChapterTime(createdAt, timeZone, "yyyy-MM-dd");
  if (first && joinedOn > first.endsOn) return first.name;
  return (await termOnDay(db, createdAt))?.name ?? null;
}

/** An author's page, or null for anyone without one: a deleted account, or nobody. */
export async function getAuthor(db: Database, access: Access, id: string) {
  const [row] = await db
    .select({ ...authorColumns, createdAt: members.createdAt })
    .from(members)
    .where(eq(members.id, id));
  if (!row || row.deletedAt) return null;
  const [photos, fields, memberSince, published] = await allIn(db, [
    async () => loadPhotoUrls(db, [id], "small"),
    async () => readProfileFields(db, access.memberId, id),
    async () => joinedTerm(db, id, row.createdAt),
    async () =>
      db.$count(
        blogPosts,
        and(eq(blogPosts.authorMemberId, id), eq(blogPosts.state, "published")),
      ),
  ]);
  return {
    id,
    name: memberName(row),
    initials: memberInitials(row),
    photoUrl: photos.get(id) ?? null,
    /** Their profile's About, if this member may read it. */
    bio: fields.find((f) => f.name === "About")?.value ?? null,
    memberSince,
    posts: published,
  };
}

export type PostPage = {
  id: string;
  title: string;
  body: string;
  /** The links in it that show a preview card. */
  cards: string[];
  coverUrl: string | null;
  coverDescription: string;
  categories: Category[];
  tags: string[];
  readers: Readers;
  readMinutes: number;
  author: Author;
  published: boolean;
  /** When it was published, or for one that isn't, when it was last saved. */
  date: string;
  publishAt: string | null;
  editedAt: string | null;
  featured: boolean;
  commentsOff: boolean;
  /** For the author and publishers only. */
  views: number | null;
  /** What waits for approval, since when; the page shows it as submitted. */
  waiting: { at: string; changes: boolean } | null;
  likes: number;
  liked: boolean;
  comments: number;
  can: {
    edit: boolean;
    approve: boolean;
    unpublish: boolean;
    feature: boolean;
    delete: boolean;
    turnOffComments: boolean;
  };
};

/**
 * A post as this member may see it, or null when there's none for them. The
 * author and publishers see changes that wait for approval in place of what's
 * published.
 */
export async function getBlogPost(
  db: Database,
  access: Access,
  id: string,
): Promise<PostPage | null> {
  const [row] = await posts(db).where(eq(blogPosts.id, id));
  if (!row || !canReadPost(access, row.post)) return null;
  const { post } = row;
  const publisher = isPublisher(access);
  const own = post.authorMemberId === access.memberId;
  const published = post.state === "published";
  const changes =
    (own || publisher) && post.pendingSubmittedAt ? post.pendingEdit : null;
  const shown = changes ?? post;
  const [author, links, categories, counts, likes, liked, comments] =
    await allIn(db, [
      async () => authorsOf(db, [row.author]),
      async () =>
        imageLinks(db, [shown.coverFileId, ...richTextFileIds(shown.body)]),
      async () =>
        changes
          ? listCategories(db).then((all) =>
              all.filter((c) => changes.categoryIds.includes(c.id)),
            )
          : categoriesOf(db, [post.id]).then((m) => m.get(post.id) ?? []),
      async () =>
        own || publisher
          ? db.$count(blogPostViews, eq(blogPostViews.postId, post.id))
          : null,
      async () => db.$count(blogLikes, eq(blogLikes.postId, post.id)),
      async () =>
        db.$count(
          blogLikes,
          and(
            eq(blogLikes.postId, post.id),
            eq(blogLikes.memberId, access.memberId),
          ),
        ),
      async () => db.$count(blogComments, eq(blogComments.postId, post.id)),
    ]);
  const waitingSince =
    own || publisher
      ? (post.pendingSubmittedAt ??
        (post.state === "submitted" ? post.submittedAt : null))
      : null;
  return {
    id: post.id,
    title: shown.title,
    body: withFigures(shown.body, links),
    cards: richTextPreviewLinks(shown.body),
    coverUrl: (shown.coverFileId && links.get(shown.coverFileId)) || null,
    coverDescription: shown.coverDescription,
    categories,
    tags: shown.tags,
    readers: shown.readers,
    readMinutes: readMinutes(shown.body),
    author: author(row.author),
    published,
    date: (post.publishedAt ?? post.savedAt).toISOString(),
    publishAt: post.publishAt?.toISOString() ?? null,
    editedAt: post.editedAt?.toISOString() ?? null,
    featured: post.featuredAt !== null,
    commentsOff: post.commentsOff,
    views: published ? counts : null,
    waiting: waitingSince
      ? { at: waitingSince.toISOString(), changes: published }
      : null,
    likes,
    liked: liked > 0,
    comments,
    can: {
      edit: canEditPost(access, post) && (publisher || !waitingSince),
      approve: publisher && waitingSince !== null,
      // A former member has no drafts for it to go back to.
      unpublish: publisher && published && !row.author.deletedAt,
      feature: publisher && published,
      delete: canDeletePost(access, post),
      turnOffComments: published && canDeletePost(access, post),
    },
  };
}

/** The posts published just before and after this one. */
export async function getNeighbours(db: Database, id: string) {
  const [post] = await db
    .select({ at: blogPosts.publishedAt })
    .from(blogPosts)
    .where(and(eq(blogPosts.id, id), eq(blogPosts.state, "published")));
  if (!post) return { previous: null, next: null };
  const at = post.at!;
  const beside = async (after: boolean) => {
    const beyond = after ? gt : lt;
    const by = after ? asc : desc;
    const [found] = await db
      .select({ id: blogPosts.id, title: blogPosts.title })
      .from(blogPosts)
      .where(
        and(
          eq(blogPosts.state, "published"),
          or(
            beyond(blogPosts.publishedAt, at),
            and(eq(blogPosts.publishedAt, at), beyond(blogPosts.id, id)),
          ),
        ),
      )
      .orderBy(by(blogPosts.publishedAt), by(blogPosts.id))
      .limit(1);
    return found ?? null;
  };
  const [previous, next] = await allIn(db, [
    () => beside(false),
    () => beside(true),
  ]);
  return { previous, next };
}

/** Up to 3 published posts sharing a category or tag, newest first. */
export async function listRelated(
  db: Database,
  id: string,
): Promise<PostCard[]> {
  const [post] = await db
    .select({ tags: blogPosts.tags })
    .from(blogPosts)
    .where(eq(blogPosts.id, id));
  if (!post) return [];
  const own = db
    .select({ id: blogPostCategories.categoryId })
    .from(blogPostCategories)
    .where(eq(blogPostCategories.postId, id));
  const rows = await posts(db)
    .where(
      and(
        eq(blogPosts.state, "published"),
        ne(blogPosts.id, id),
        or(
          post.tags.length
            ? arrayOverlaps(blogPosts.tags, post.tags)
            : undefined,
          inArray(
            blogPosts.id,
            db
              .select({ id: blogPostCategories.postId })
              .from(blogPostCategories)
              .where(inArray(blogPostCategories.categoryId, own)),
          ),
        ),
      ),
    )
    .orderBy(desc(blogPosts.publishedAt), desc(blogPosts.id))
    .limit(3);
  return toCards(db, rows);
}

export type Comment = {
  id: string;
  parentId: string | null;
  author: Author;
  text: string;
  at: string;
  likes: number;
  liked: boolean;
  canDelete: boolean;
};

/** A published post's comments and replies, the oldest first, or null when there's no such post. */
export async function listComments(
  db: Database,
  access: Access,
  postId: string,
): Promise<Comment[] | null> {
  const [post] = await db
    .select()
    .from(blogPosts)
    .where(and(eq(blogPosts.id, postId), eq(blogPosts.state, "published")));
  if (!post) return null;
  const rows = await db
    .select({
      comment: blogComments,
      author: authorColumns,
      likes: sql<number>`(select count(*)::int from ${blogCommentLikes} where ${blogCommentLikes.commentId} = ${blogComments.id})`,
      liked: sql<boolean>`exists (select 1 from ${blogCommentLikes} where ${blogCommentLikes.commentId} = ${blogComments.id} and ${blogCommentLikes.memberId} = ${access.memberId})`,
    })
    .from(blogComments)
    .innerJoin(members, eq(members.id, blogComments.authorMemberId))
    .where(eq(blogComments.postId, postId))
    .orderBy(asc(blogComments.createdAt), asc(blogComments.id));
  const author = await authorsOf(
    db,
    rows.map((r) => r.author),
  );
  const deletesAny = canDeletePost(access, post);
  return rows.map((r) => ({
    id: r.comment.id,
    parentId: r.comment.parentId,
    author: author(r.author),
    text: r.comment.text,
    at: r.comment.createdAt.toISOString(),
    likes: r.likes,
    liked: r.liked,
    canDelete: deletesAny || r.comment.authorMemberId === access.memberId,
  }));
}

export type EditorPost = {
  id: string;
  fields: BlogFields;
  /** A link for each stored image the fields show. */
  images: Record<string, string>;
  state: BlogPost["state"];
  /** A published post's address, which it keeps until another is chosen. */
  liveSlug: string | null;
  savedAt: string;
  publishAt: string | null;
  sentBack: { by: string; at: string; note: string } | null;
};

/** What the editor opens with, or null when this member can't edit the post. */
export async function getEditorPost(
  db: Database,
  access: Access,
  id: string,
): Promise<EditorPost | null> {
  const [row] = await db
    .select({ post: blogPosts, by: authorColumns })
    .from(blogPosts)
    .leftJoin(members, eq(members.id, blogPosts.sentBackByMemberId))
    .where(eq(blogPosts.id, id));
  if (!row || !canEditPost(access, row.post)) return null;
  const { post, by } = row;
  const waiting = post.state === "submitted" || post.pendingSubmittedAt;
  if (waiting && !isPublisher(access)) return null;
  const fields = await editableFields(db, post);
  return {
    id: post.id,
    fields,
    images: Object.fromEntries(
      await imageLinks(db, [
        fields.coverFileId,
        fields.sharingImageFileId,
        ...richTextFileIds(fields.body),
      ]),
    ),
    state: post.state,
    liveSlug: post.state === "published" ? post.slug : null,
    savedAt: post.savedAt.toISOString(),
    publishAt: post.publishAt?.toISOString() ?? null,
    sentBack:
      post.sentBackAt && by
        ? {
            by: by.deletedAt ? FORMER_MEMBER : memberName(by),
            at: post.sentBackAt.toISOString(),
            note: post.sentBackNote!,
          }
        : null,
  };
}

/** A post's versions, the current one and then the newest first, for someone who can edit it. */
export async function listVersions(
  db: Database,
  access: Access,
  postId: string,
): Promise<{ id: string; at: string; by: string }[] | null> {
  const post = await getEditorPost(db, access, postId);
  if (!post) return null;
  const rows = await db
    .select({
      id: blogPostVersions.id,
      at: blogPostVersions.savedAt,
      by: authorColumns,
    })
    .from(blogPostVersions)
    .innerJoin(members, eq(members.id, blogPostVersions.savedByMemberId))
    .where(eq(blogPostVersions.postId, postId))
    // Words kept from a refused save are newer than the copy the post has.
    .orderBy(
      desc(eq(blogPostVersions.savedAt, new Date(post.savedAt))),
      desc(blogPostVersions.savedAt),
      desc(blogPostVersions.id),
    );
  return rows.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    by: r.by.deletedAt ? FORMER_MEMBER : memberName(r.by),
  }));
}

/** Chapter settings › Blog: the categories with their counts, and the website's files. */
export async function getBlogSettings(db: Database) {
  const [categories, publicPosts, [list], failed] = await allIn(db, [
    async () =>
      db
        .select({
          id: blogCategories.id,
          name: blogCategories.name,
          sortOrder: blogCategories.sortOrder,
          posts: count(blogPosts.id),
        })
        .from(blogCategories)
        .leftJoin(
          blogPostCategories,
          eq(blogPostCategories.categoryId, blogCategories.id),
        )
        .leftJoin(
          blogPosts,
          and(
            eq(blogPosts.id, blogPostCategories.postId),
            eq(blogPosts.state, "published"),
          ),
        )
        .groupBy(blogCategories.id)
        .orderBy(asc(blogCategories.sortOrder), asc(blogCategories.name)),
    async () =>
      db.$count(
        blogPosts,
        and(eq(blogPosts.state, "published"), eq(blogPosts.readers, "public")),
      ),
    async () =>
      db
        .select({ at: storedFiles.confirmedAt })
        .from(storedFiles)
        .where(eq(storedFiles.key, POST_LIST_KEY)),
    async () =>
      db.$count(
        outbox,
        and(
          eq(outbox.kind, REBUILD_KIND),
          isNull(outbox.doneAt),
          gt(outbox.attempts, 0),
        ),
      ),
  ]);
  return {
    categories,
    publicPosts,
    rebuiltAt: list?.at?.toISOString() ?? null,
    rebuildFailed: failed > 0,
  };
}

export type BlogImpact = { drafts: number; stays: boolean };

/** What deleting a member's account does to the blog, for its confirmation. */
export async function blogImpact(
  db: Database,
  memberId: string,
): Promise<BlogImpact> {
  const [drafts, published, comments] = await allIn(db, [
    async () =>
      db.$count(
        blogPosts,
        and(
          eq(blogPosts.authorMemberId, memberId),
          ne(blogPosts.state, "published"),
        ),
      ),
    async () =>
      db.$count(
        blogPosts,
        and(
          eq(blogPosts.authorMemberId, memberId),
          eq(blogPosts.state, "published"),
        ),
      ),
    async () =>
      db.$count(blogComments, eq(blogComments.authorMemberId, memberId)),
  ]);
  return { drafts, stays: published + comments > 0 };
}
