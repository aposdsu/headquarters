import { User } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { MemberAvatar } from "@/components/ui/avatar";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { feedQuery, NO_FILTERS } from "@/lib/blog-feed";
import { cn } from "@/lib/utils";
import { loadFeed } from "@/server/blog/feed";
import { getAuthor } from "@/server/blog/read";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { plural } from "../../../groups/parts";
import { EmptyBox } from "../../empty-box";
import { AuthorPosts } from "./author-posts";

// An author's page: who they are and their published posts.
export const instant = false;

export default async function BlogAuthorPage({
  params,
}: PageProps<"/blog/authors/[id]">) {
  await requireFeature("blog");
  const access = await getRequestAccess();
  if (!access) notFound();
  const { id } = await params;
  const db = getDb();
  const author = z.uuid().safeParse(id).success
    ? await getAuthor(db, access, id)
    : null;
  if (!author) {
    return (
      <Page title="Author not found" width="list">
        <EmptyBox
          icon={User}
          title="This author's page is gone"
          text="Their account was deleted. Their posts stay on the Blog as Former member."
        >
          <Link href="/blog" className={buttonClass()}>
            Back to Blog
          </Link>
        </EmptyBox>
      </Page>
    );
  }
  const filters = { ...NO_FILTERS, author: id };
  const [first, { timeZone }, profiles] = await Promise.all([
    loadFeed(db, access, filters),
    getChapterSettings(db),
    isOn(db, "roster", access),
  ]);
  return (
    <Page title={author.name} width="list" titleInContent>
      <div className="mb-6 flex items-start gap-4">
        <MemberAvatar
          initials={author.initials ?? ""}
          photoUrl={author.photoUrl}
          size={64}
        />
        <div className="min-w-0">
          <h1
            id="page-title"
            tabIndex={-1}
            className="text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
          >
            {author.name}
          </h1>
          {author.bio && (
            <p className="mt-1 line-clamp-3 text-fg-muted">{author.bio}</p>
          )}
          <p className={cn("mt-2 text-fg-muted tabular-nums", TYPE.small)}>
            {[
              plural(author.posts, "post"),
              author.memberSince && `Member since ${author.memberSince}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {profiles && (
            <Link
              href={`/members/${id}`}
              className={buttonClass("default", "control", "mt-3")}
            >
              View profile
            </Link>
          )}
        </div>
      </div>
      <AuthorPosts
        first={first}
        query={feedQuery(filters)}
        timeZone={timeZone}
        nowIso={now().toISOString()}
      />
    </Page>
  );
}
