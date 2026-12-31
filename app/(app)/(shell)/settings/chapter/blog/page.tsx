import { CircleAlert } from "lucide-react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getBlogSettings } from "@/server/blog/read";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { appUrl } from "@/server/jobs/qstash";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { CategoriesBox } from "./categories-box";
import { CopyAddress } from "./copy-address";

// Settings › Chapter › Blog: the categories posts are filed under, and the
// addresses the chapter website reads public posts from.
export const instant = false;

export default async function BlogSettingsPage() {
  await requireFeature("blog");
  const access = await getRequestAccess();
  if (!access || !can(access, "publish-blog-posts")) return <NoPermission />;
  const db = getDb();
  const [blog, { timeZone }] = await Promise.all([
    getBlogSettings(db),
    getChapterSettings(db),
  ]);
  const small = cn("text-fg-muted", TYPE.small);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="mb-4 text-fg-muted">
          Categories help members find posts, here and on the chapter website.
        </p>
        <CategoriesBox categories={blog.categories} />
      </div>
      <section
        aria-labelledby="blog-website"
        className="overflow-hidden rounded-md border border-border-default"
      >
        <h3
          id="blog-website"
          className={cn(
            "border-b border-border-default bg-canvas-subtle px-4 py-3",
            TYPE.sectionTitle,
          )}
        >
          For the chapter website
        </h3>
        <p className={cn("px-4 py-3", small)}>
          The chapter website reads public posts from these two addresses.
          Members-only posts and drafts are never in them.
        </p>
        <ul className="divide-y divide-border-muted border-y border-border-muted">
          <CopyAddress
            name="RSS feed"
            address={appUrl("/blog-public/feed.xml")}
            label="Copy RSS feed address"
          />
          <CopyAddress
            name="JSON list of public posts"
            address={appUrl("/blog-public/posts.json")}
            label="Copy JSON list address"
          />
        </ul>
        {blog.rebuildFailed ? (
          <p
            className={cn(
              "flex gap-2 px-4 py-3 text-attention-subtle-fg",
              TYPE.small,
            )}
          >
            <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
            The last rebuild didn&apos;t finish. The app tries again in a few
            minutes.
          </p>
        ) : (
          <p className={cn("px-4 py-3 tabular-nums", small)}>
            {blog.publicPosts === 0
              ? "No public posts yet, so both are empty."
              : blog.rebuiltAt &&
                `Last rebuilt ${formatChapterTime(new Date(blog.rebuiltAt), timeZone, "MMM d, h:mm a")}`}
          </p>
        )}
      </section>
    </div>
  );
}
