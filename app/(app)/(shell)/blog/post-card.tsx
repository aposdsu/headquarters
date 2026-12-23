"use client";

import { Pin } from "lucide-react";
import Link from "next/link";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { showWholeRing } from "@/lib/whole-ring";
import type { PostCard as Post } from "@/server/blog/read";
import {
  AuthorAvatar,
  AuthorName,
  CategoryLinks,
  ReadersLabel,
} from "./post-parts";
import { shortDay } from "./when";

const box =
  "relative flex rounded-md border border-border-default bg-canvas max-md:flex-col max-md:overflow-hidden";
const beside =
  "aspect-video w-full shrink-0 bg-canvas-subtle max-md:order-first md:w-44 md:self-start md:rounded-md lg:w-60";

/** A post in the feed: the whole card opens it, its labels and author stay their own links. */
export function PostCard({
  post,
  timeZone,
  nowIso,
  featured = false,
  onCategory,
}: {
  post: Post;
  timeZone: string;
  nowIso: string;
  /** Pinned to the top, with its cover across the card. */
  featured?: boolean;
  /** Filters the feed the card is in. Without it a label opens the Blog filtered. */
  onCategory?: (id: string) => void;
}) {
  return (
    <article
      className={cn(
        box,
        "hover:bg-canvas-subtle has-[[data-post]:focus-visible]:outline-2 has-[[data-post]:focus-visible]:outline-offset-2 has-[[data-post]:focus-visible]:outline-[var(--focus-ring)]",
        featured ? "flex-col overflow-hidden" : "md:flex-wrap md:gap-4 md:p-4",
      )}
    >
      <div
        className={cn(
          "flex-1 max-md:p-4",
          featured ? "min-w-0 p-4" : "min-w-0 md:min-w-40",
        )}
      >
        {(featured || post.categories.length > 0) && (
          <div className="relative z-10 mb-2 flex w-fit flex-wrap items-center gap-2">
            {featured && (
              <StatusLabel variant="accent" className="gap-1">
                <span className="flex items-center gap-1">
                  <Pin aria-hidden className="size-3" />
                  <span>Featured</span>
                </span>
              </StatusLabel>
            )}
            <CategoryLinks categories={post.categories} onChoose={onCategory} />
          </div>
        )}
        <h2 className={cn("line-clamp-2", TYPE.sectionTitle)}>
          <Link
            href={`/blog/${post.id}`}
            data-post
            className="outline-none! after:absolute after:inset-0"
            onKeyUp={(e) => showWholeRing(e, "article")}
          >
            {post.title}
          </Link>
        </h2>
        <p className="mt-1 line-clamp-2 text-fg-muted">{post.excerpt}</p>
        <div
          className={cn(
            "mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-muted",
            TYPE.small,
          )}
        >
          <AuthorAvatar author={post.author} size={24} />
          <AuthorName author={post.author} className="relative z-10" />
          <span className="tabular-nums">
            · {shortDay(post.publishedAt, timeZone, nowIso)} ·{" "}
            {post.readMinutes} min read
          </span>
          <span className="max-md:mt-1 max-md:flex max-md:basis-full md:ml-auto">
            <ReadersLabel readers={post.readers} />
          </span>
        </div>
      </div>
      {post.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- a private file's link, which expires
        <img
          src={post.coverUrl}
          alt=""
          loading="lazy"
          className={cn(
            "object-cover outline-1 -outline-offset-1 outline-border-muted",
            featured
              ? "order-first aspect-video w-full md:aspect-auto md:h-[280px]"
              : beside,
          )}
        />
      )}
    </article>
  );
}

const bar =
  "h-3 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none";

/** Three cards on their way. */
export function SkeletonCards() {
  return [0, 1, 2].map((i) => (
    <div
      key={i}
      aria-hidden
      className={cn(box, "md:flex-wrap md:gap-4 md:p-4")}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3 max-md:p-4 md:min-w-40">
        <div className={cn(bar, "w-1/5")} />
        <div className={cn(bar, "w-3/4")} />
        <div className={cn(bar, "w-full")} />
        <div className={cn(bar, "w-4/5")} />
        <div className={cn(bar, "w-2/5")} />
      </div>
      <div className={cn(beside, "animate-pulse motion-reduce:animate-none")} />
    </div>
  ));
}
