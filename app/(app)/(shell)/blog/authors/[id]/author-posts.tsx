"use client";

import type { FeedBatch } from "@/server/blog/feed";
import { PostList } from "../../post-list";
import { useEndlessPosts } from "../../use-endless-posts";

export function AuthorPosts({
  first,
  query,
  timeZone,
  nowIso,
}: {
  first: FeedBatch;
  query: string;
  timeZone: string;
  nowIso: string;
}) {
  const list = useEndlessPosts(first, query);
  return (
    <div className="lg:max-w-[800px]">
      <PostList
        list={list}
        timeZone={timeZone}
        nowIso={nowIso}
        empty={
          <p className="rounded-md border border-border-default px-4 py-3 text-fg-muted">
            No posts yet.
          </p>
        }
      />
    </div>
  );
}
