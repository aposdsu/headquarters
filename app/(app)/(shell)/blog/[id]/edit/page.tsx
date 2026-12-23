import { notFound } from "next/navigation";
import { z } from "zod";
import { getBlogPost, getEditorPost } from "@/server/blog/read";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { loadEditor } from "../../editor/load-editor";
import { PostEditor } from "../../editor/post-editor";
import { PostNotFound } from "../../post-not-found";
import { ToPost } from "./to-post";

// Editing a draft or a published post, for its author and, once it's
// published, for publishers.
export const instant = false;

export default async function EditBlogPostPage({
  params,
}: PageProps<"/blog/[id]/edit">) {
  await requireFeature("blog");
  const access = await getRequestAccess();
  if (!access) notFound();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return <PostNotFound />;
  const db = getDb();
  const post = await getEditorPost(db, access, id);
  if (!post) {
    // One they can read but not change now, such as their own while it waits.
    if (await getBlogPost(db, access, id)) {
      return <ToPost id={id} />;
    }
    return <PostNotFound />;
  }
  return (
    <PostEditor key={id} data={await loadEditor(db, access)} post={post} />
  );
}
