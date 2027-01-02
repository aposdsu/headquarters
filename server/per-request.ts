import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { cache } from "react";

// With prefetching on, Next draws a page's layouts twice for one request (once
// to prepare what the browser keeps for moving between pages, once for the
// page itself), and React's `cache` is separate for each of the two. The
// request's work store is the same for both, so a read wrapped here runs once
// for the request.
const answers = new WeakMap<object, Map<unknown, Promise<unknown>>>();

/**
 * Wraps a read that takes no input so it runs once per request, however many
 * of a page's layouts and parts ask, and however many times Next draws them.
 * Outside a request being drawn (tests, jobs), it is React's `cache` alone.
 */
export function perRequest<T>(read: () => Promise<T>): () => Promise<T> {
  const perRender = cache(read);
  return () => {
    const request = workAsyncStorage.getStore();
    // Building the site prepares pages in several passes that each end by
    // cancelling what is left, so an answer is never shared between them.
    if (!request || request.isBuildTimePrerendering) return perRender();
    let mine = answers.get(request);
    if (!mine) answers.set(request, (mine = new Map()));
    let answer = mine.get(read) as Promise<T> | undefined;
    if (!answer) mine.set(read, (answer = perRender()));
    return answer;
  };
}
