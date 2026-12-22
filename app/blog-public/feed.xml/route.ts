import { buildFeed, FEED_KEY } from "@/server/blog/public-files";
import { publicFile } from "@/server/blog/public-routes";
import { appUrl } from "@/server/jobs/qstash";

/** The blog's RSS feed. */
export const GET = () =>
  publicFile(
    FEED_KEY,
    "application/rss+xml; charset=utf-8",
    buildFeed(
      { title: "Blog", link: appUrl("/"), self: appUrl(`/${FEED_KEY}`) },
      [],
    ),
  );
