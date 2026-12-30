import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { feedQuery, parseFeed } from "@/lib/blog-feed";
import { loadFeed, loadFeedChoices } from "@/server/blog/feed";
import { countTabs, listOwnPosts, listWaiting } from "@/server/blog/read";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb, type Database } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import type { Access } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { BlogTabs, type BlogTab } from "./blog-tabs";
import { FeedView } from "./feed-view";
import { DraftRows, WaitingRows } from "./post-rows";

// The chapter blog: the feed of published posts, the member's own drafts,
// and, for people who publish, the posts waiting for them.
export const instant = false;

type Params = Record<string, string | string[] | undefined>;

export default async function BlogPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  await requireFeature("blog");
  const access = await getRequestAccess();
  if (!access) notFound();
  const db = getDb();
  const params = await searchParams;
  const counts = await countTabs(db, access);
  const tab: BlogTab =
    params.tab === "drafts" ||
    (params.tab === "waiting" && counts.waiting !== null)
      ? params.tab
      : "feed";
  return (
    <Page
      title="Blog"
      width="list"
      tabs={<BlogTabs value={tab} {...counts} />}
      actions={
        <Link
          href="/blog/new"
          aria-label="New post"
          className={buttonClass(
            "primary",
            "control",
            "max-md:size-9 max-md:px-0",
          )}
        >
          <Plus aria-hidden />
          <span className="max-md:hidden">New post</span>
        </Link>
      }
    >
      {tab === "feed" ? (
        <Feed db={db} access={access} params={params} />
      ) : (
        <div className="max-w-[800px]">
          <Rows db={db} access={access} tab={tab} />
        </div>
      )}
    </Page>
  );
}

async function Feed({
  db,
  access,
  params,
}: {
  db: Database;
  access: Access;
  params: Params;
}) {
  const filters = parseFeed(params);
  const [first, choices] = await Promise.all([
    loadFeed(db, access, filters),
    loadFeedChoices(db),
  ]);
  return (
    <FeedView
      first={first}
      firstQuery={feedQuery(filters)}
      choices={choices}
      nowIso={now().toISOString()}
    />
  );
}

async function Rows({
  db,
  access,
  tab,
}: {
  db: Database;
  access: Access;
  tab: "drafts" | "waiting";
}) {
  const { timeZone } = await getChapterSettings(db);
  return tab === "drafts" ? (
    <DraftRows
      rows={await listOwnPosts(db, access.memberId)}
      timeZone={timeZone}
      now={now()}
    />
  ) : (
    <WaitingRows rows={await listWaiting(db)} timeZone={timeZone} />
  );
}
