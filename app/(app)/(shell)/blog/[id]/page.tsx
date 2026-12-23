import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { RICH_TEXT } from "@/components/rich-text-style";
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
import { Page } from "../../../_shell/page-frame";
import { Box, plural } from "../../groups/parts";
import { PostNotFound } from "../post-not-found";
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
// author and, while it waits for approval, by publishers.
export const instant = false;

export default async function BlogPostPage({
  params,
}: PageProps<"/blog/[id]">) {
  await requireFeature("blog");
  const access = await getRequestAccess();
  if (!access) notFound();
  const { id } = await params;
  const db = getDb();
  const post = z.uuid().safeParse(id).success
    ? await getBlogPost(db, access, id)
    : null;
  if (!post) return <PostNotFound />;
  const [{ timeZone }, previews] = await Promise.all([
    getChapterSettings(db),
    keptPreviews(db, post.cards),
  ]);
  return (
    <Page title={post.title} width="reading" titleInContent>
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
        <div className="mb-3 flex flex-wrap gap-2 md:empty:hidden">
          <CategoryLinks categories={post.categories} />
          <span className="md:hidden">
            <ReadersLabel readers={post.readers} />
          </span>
        </div>
        <h1
          id="page-title"
          tabIndex={-1}
          className="text-xl leading-7 font-semibold wrap-anywhere lg:text-2xl lg:leading-8"
        >
          {post.title || "Untitled post"}
        </h1>
        <div className="mt-3 flex items-center gap-3">
          <AuthorAvatar author={post.author} size={32} />
          <div className="min-w-0 flex-1">
            <AuthorName author={post.author} />
            <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
              {byline(post, timeZone)}
            </p>
          </div>
          <span className="max-md:hidden">
            <ReadersLabel readers={post.readers} />
          </span>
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
          {/* Placeholder copy, not yet worded by the designer. */}
          <SectionBoundary message="Couldn't load the other posts.">
            <Suspense fallback={<Loading />}>
              <MorePosts id={post.id} timeZone={timeZone} />
            </Suspense>
          </SectionBoundary>
        </>
      )}
      {/* The sticky bar's room at the end of the page. */}
      {post.can.approve && <div aria-hidden className="h-[69px] lg:hidden" />}
    </Page>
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
async function MorePosts({ id, timeZone }: { id: string; timeZone: string }) {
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
          // Placeholder copy, not yet worded by the designer.
          aria-label="More posts"
          className="mt-6 grid gap-4 md:grid-cols-2"
        >
          {previous && <Neighbour label="Previous post" post={previous} />}
          {next && (
            <Neighbour
              label="Next post"
              post={next}
              className="text-right md:col-start-2"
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
