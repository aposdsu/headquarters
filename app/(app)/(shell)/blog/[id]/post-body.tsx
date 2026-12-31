import Link from "next/link";
import { Newspaper } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { z } from "zod";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { RICH_TEXT } from "@/components/rich-text-style";
import { buttonClass } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { splitAtPreviews } from "@/lib/rich-text";
import { cn } from "@/lib/utils";
import {
  getBlogPost,
  getNeighbours,
  listComments,
  listRelated,
  type PostPage,
} from "@/server/blog/read";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { keptPreviews } from "@/server/links/previews";
import { getRequestAccess } from "@/server/request";
import { Box, plural } from "../../groups/parts";
import { EmptyBox } from "../empty-box";
import {
  AuthorAvatar,
  AuthorName,
  CategoryLinks,
  CoverThumb,
  LabelLink,
  ReadersLabel,
} from "../post-parts";
import { dayAndTime, shortDay, weekday } from "../when";
import { Approval } from "./approval";
import { Comments } from "./comments";
import { PostMenu } from "./post-menu";
import { Reactions } from "./reactions";
import { SectionBoundary } from "./section-boundary";

// A post: read by every member once it's published, and before that by its
// author and, while it waits for approval, by publishers. For its own page,
// and for the details panel beside Notifications, where it's arranged as on
// phones.

/** No such post, or none this member may open, which look the same. */
export const POST_NOT_FOUND = "This post doesn't exist or was deleted.";

/**
 * The post's title and body; in the panel, with no heading of its own. "gone"
 * for a post this member can't open; null for someone signed out.
 */
export async function postPage(
  id: string,
  { narrow = false }: { narrow?: boolean } = {},
): Promise<{ title: string; body: ReactNode } | "gone" | null> {
  await requireFeature("blog");
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const post = z.uuid().safeParse(id).success
    ? await getBlogPost(db, access, id)
    : null;
  if (!post) return "gone";
  const [{ timeZone }, previews] = await Promise.all([
    getChapterSettings(db),
    keptPreviews(db, post.cards),
  ]);
  const body = (
    <>
      <article>
        {post.waiting && (
          <Approval
            post={post}
            submitted={weekday(post.waiting.at, timeZone)}
            timeZone={timeZone}
          />
        )}
        {post.coverUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- a private file's link, which expires
          <img
            src={post.coverUrl}
            alt={post.coverDescription}
            className="mb-4 aspect-video w-full rounded-md object-cover outline-1 -outline-offset-1 outline-border-muted"
          />
        )}
        <div
          className={cn(
            "mb-3 flex flex-wrap gap-2",
            narrow ? "empty:hidden" : "md:empty:hidden",
          )}
        >
          <CategoryLinks categories={post.categories} />
          <span className={narrow ? undefined : "md:hidden"}>
            <ReadersLabel readers={post.readers} />
          </span>
        </div>
        {/* The panel's own title names the post. */}
        {!narrow && (
          <h1
            id="page-title"
            tabIndex={-1}
            className="text-xl leading-7 font-semibold wrap-anywhere lg:text-2xl lg:leading-8"
          >
            {post.title || "Untitled post"}
          </h1>
        )}
        <div className={cn("flex items-center gap-3", !narrow && "mt-3")}>
          <AuthorAvatar author={post.author} size={32} />
          <div className="min-w-0 flex-1">
            <AuthorName author={post.author} />
            <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
              {byline(post, timeZone)}
            </p>
          </div>
          {!narrow && (
            <span className="max-md:hidden">
              <ReadersLabel readers={post.readers} />
            </span>
          )}
        </div>
        {(post.can.edit || post.can.delete) && !post.can.approve && (
          <PostMenu post={post} memberId={access.memberId} />
        )}
        <div className="mt-6 flex flex-col gap-2">
          {/* Each previewed link's card goes under its paragraph. */}
          {splitAtPreviews(post.body, (url) => previews.has(url)).map(
            (part, i) =>
              part.kind === "card" ? (
                <LinkPreviewCard key={i} preview={previews.get(part.url)!} />
              ) : (
                <div
                  key={i}
                  className={RICH_TEXT}
                  // Sanitised before it was saved (lib/rich-text.ts).
                  dangerouslySetInnerHTML={{ __html: part.html }}
                />
              ),
          )}
        </div>
        {post.tags.length > 0 && (
          <div className="mt-6 flex flex-wrap gap-2">
            {post.tags.map((tag) => (
              <LabelLink
                key={tag}
                href={`/blog?tag=${encodeURIComponent(tag)}`}
              >
                #{tag}
              </LabelLink>
            ))}
          </div>
        )}
      </article>
      {post.published && (
        <>
          <Reactions key={post.id} post={post} />
          <SectionBoundary message="Couldn't load the comments.">
            <Suspense fallback={<Loading />}>
              <PostComments post={post} timeZone={timeZone} />
            </Suspense>
          </SectionBoundary>
          <SectionBoundary message="Couldn't load the other posts.">
            <Suspense fallback={<Loading />}>
              <MorePosts id={post.id} timeZone={timeZone} narrow={narrow} />
            </Suspense>
          </SectionBoundary>
        </>
      )}
      {/* The sticky bar's room at the end of the page. */}
      {post.can.approve && !narrow && (
        <div aria-hidden className="h-17.25 lg:hidden" />
      )}
    </>
  );
  return { title: post.title, body };
}

/** The panel's body for a post this member can't open. */
export function PostGone() {
  return (
    <EmptyBox icon={Newspaper} title={POST_NOT_FOUND}>
      <Link href="/blog" className={buttonClass()}>
        Back to Blog
      </Link>
    </EmptyBox>
  );
}

function byline(post: PostPage, timeZone: string): string {
  const day = (iso: string) =>
    formatChapterTime(new Date(iso), timeZone, "EEE, MMM d, yyyy");
  return [
    post.published || !post.publishAt
      ? day(post.date)
      : `Publishes ${dayAndTime(post.publishAt, timeZone)}`,
    `${post.readMinutes} min read`,
    post.editedAt &&
      `Edited ${shortDay(post.editedAt, timeZone, now().toISOString())}`,
    post.views !== null && plural(post.views, "view"),
  ]
    .filter(Boolean)
    .join(" · ");
}

const Loading = () => (
  <div
    aria-busy
    className="mt-6 overflow-hidden rounded-md border border-border-default"
  >
    <SkeletonRows />
  </div>
);

async function PostComments({
  post,
  timeZone,
}: {
  post: PostPage;
  timeZone: string;
}) {
  const comments = await listComments(
    getDb(),
    (await getRequestAccess())!,
    post.id,
  );
  return (
    <Comments
      postId={post.id}
      comments={comments ?? []}
      off={post.commentsOff}
      nowIso={now().toISOString()}
      timeZone={timeZone}
    />
  );
}

/** The posts before and after this one, and those that share a category or tag. */
async function MorePosts({
  id,
  timeZone,
  narrow,
}: {
  id: string;
  timeZone: string;
  narrow: boolean;
}) {
  const db = getDb();
  const [{ previous, next }, related] = await Promise.all([
    getNeighbours(db, id),
    listRelated(db, id),
  ]);
  const nowIso = now().toISOString();
  return (
    <>
      {(previous || next) && (
        <nav
          aria-label="More posts"
          className={cn("mt-6 grid gap-4", !narrow && "md:grid-cols-2")}
        >
          {previous && <Neighbour label="Previous post" post={previous} />}
          {next && (
            <Neighbour
              label="Next post"
              post={next}
              className={cn("text-right", !narrow && "md:col-start-2")}
            />
          )}
        </nav>
      )}
      {related.length > 0 && (
        <div className="mt-4">
          <Box title="Related posts">
            {related.map((r) => (
              <li key={r.id} className="border-border-muted not-first:border-t">
                <Link
                  href={`/blog/${r.id}`}
                  className="flex min-h-14 items-center gap-3 px-4 py-2 focus-inside hover:bg-control-hover"
                >
                  {r.coverUrl && <CoverThumb url={r.coverUrl} />}
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate", TYPE.itemTitle)}>
                      {r.title}
                    </span>
                    <span
                      className={cn(
                        "block text-fg-muted tabular-nums",
                        TYPE.small,
                      )}
                    >
                      {shortDay(r.publishedAt, timeZone, nowIso)} ·{" "}
                      {r.readMinutes} min read
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </Box>
        </div>
      )}
    </>
  );
}

function Neighbour({
  label,
  post,
  className,
}: {
  label: string;
  post: { id: string; title: string };
  className?: string;
}) {
  return (
    <Link
      href={`/blog/${post.id}`}
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-md border border-border-default px-4 py-3 hover:bg-canvas-subtle",
        className,
      )}
    >
      <span className={cn("text-fg-muted", TYPE.small)}>{label}</span>
      <span className={cn("wrap-anywhere", TYPE.itemTitle)}>{post.title}</span>
    </Link>
  );
}
