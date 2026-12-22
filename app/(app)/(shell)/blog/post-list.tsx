"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { PostCard, SkeletonCards } from "./post-card";
import type { useEndlessPosts } from "./use-endless-posts";

/** The endless column of post cards, on the Blog and on an author's page. */
export function PostList({
  list: {
    posts,
    hasMore,
    changing,
    loadingMore,
    failed: problem,
    announcement,
    sentinel,
    retry,
  },
  timeZone,
  nowIso,
  empty,
  pinFeatured = false,
  onCategory,
}: {
  list: ReturnType<typeof useEndlessPosts>;
  timeZone: string;
  nowIso: string;
  /** Shown when there are no posts. */
  empty: ReactNode;
  /** The featured post is first in the list, and drawn as featured. */
  pinFeatured?: boolean;
  onCategory?: (id: string) => void;
}) {
  const failed = (
    <Flash variant="danger" action={<Button onClick={retry}>Try again</Button>}>
      HQ couldn&apos;t load this page. Check your connection and try again.
    </Flash>
  );
  if (problem === "all") return failed;
  if (!posts.length) {
    return <div aria-busy={changing}>{empty}</div>;
  }
  return (
    <div
      aria-busy={changing || loadingMore}
      className="flex flex-col gap-3 md:gap-4"
    >
      {posts.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          timeZone={timeZone}
          nowIso={nowIso}
          featured={pinFeatured && post.featured}
          onCategory={onCategory}
        />
      ))}
      {loadingMore && <SkeletonCards />}
      {problem === "more" && failed}
      {hasMore ? (
        <div ref={sentinel} aria-hidden className="h-px" />
      ) : (
        <p className={cn("pt-2 pb-4 text-center text-fg-muted", TYPE.small)}>
          That&apos;s every post.
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
