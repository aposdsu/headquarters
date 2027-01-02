"use client";

import { useCallback, useEffect, useState } from "react";
import type { FeedBatch } from "@/server/blog/feed";
import { plural } from "@/lib/counted-words";

async function fetchBatch(query: string, after?: string): Promise<FeedBatch> {
  const params = new URLSearchParams(query);
  if (after) params.set("after", after);
  const response = await fetch(`/api/blog/posts?${params}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`The posts answered ${response.status}.`);
  return response.json();
}

/**
 * An endless list of posts for the filters in `query`. The page brings the
 * first batch for `firstQuery`; other filters load theirs, with the posts
 * before still shown, and the next batch loads as the end comes near
 * (`sentinel` marks it).
 */
export function useEndlessPosts(
  first: FeedBatch,
  firstQuery: string,
  query = firstQuery,
) {
  const [list, setList] = useState({ ...first, query: firstQuery });
  // The page was rendered again, so what it brought replaces what's here.
  const [seen, setSeen] = useState(first);
  if (first !== seen) {
    setSeen(first);
    setList({ ...first, query: firstQuery });
  }
  const [failed, setFailed] = useState<{ query: string; more: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [sentinel, setSentinel] = useState<HTMLElement | null>(null);

  const changed = list.query !== query;
  useEffect(() => {
    if (!changed) return;
    let wanted = true;
    fetchBatch(query).then(
      (batch) => wanted && setList({ ...batch, query }),
      () => wanted && setFailed({ query, more: false }),
    );
    return () => {
      wanted = false;
    };
  }, [changed, query, attempt]);

  const { next } = list;
  const loadMore = useCallback(async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const batch = await fetchBatch(query, next);
      setList((now) => {
        if (now.query !== query || now.next !== next) return now;
        const known = new Set(now.posts.map((p) => p.id));
        const fresh = batch.posts.filter((p) => !known.has(p.id));
        return { ...batch, query, posts: [...now.posts, ...fresh] };
      });
      setAnnouncement(`Loaded ${plural(batch.posts.length, "more post")}.`);
    } catch {
      setFailed({ query, more: true });
    } finally {
      setLoadingMore(false);
    }
  }, [next, query]);

  const problem = failed?.query === query ? failed : undefined;
  useEffect(() => {
    if (!sentinel || changed || loadingMore || problem) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "0px 0px 800px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, changed, loadingMore, problem, loadMore]);

  return {
    posts: list.posts,
    total: list.total,
    hasMore: next !== null,
    /** Another search or filter is on its way; the posts are the last one's. */
    changing: changed && !problem,
    loadingMore,
    failed: problem && (problem.more ? ("more" as const) : ("all" as const)),
    announcement,
    sentinel: setSentinel,
    retry: () => {
      setFailed(undefined);
      if (problem?.more) void loadMore();
      else setAttempt((n) => n + 1);
    },
  };
}
